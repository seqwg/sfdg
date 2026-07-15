"""Движок прогрева аккаунтов.

Отдельный модуль, не затрагивает рассылку (broadcast).
Реализованные действия: «в сети» (online), лайки постов (post_like),
общение между аккаунтами (chat), чтение/прокрутка ленты (scroll).
Лайки историй (story_like) пока не поддержаны установленной Pyrogram.
Состояние прогрева сохраняется в warmup_state.json и возобновляется
после перезапуска бэкенда.
"""

import asyncio
import json
import os
import random
import time
from collections import deque

from pyrogram.raw.functions.account import UpdateStatus
from pyrogram.types import InputPhoneContact

import bot
import config

# account_id → asyncio.Task активного прогрева
_tasks: dict[str, asyncio.Task] = {}

# account_id → состояние прогрева
_state: dict[str, dict] = {}

# Кольцевой буфер последних событий (для живой ленты активности)
_events: deque[dict] = deque(maxlen=300)

# Файл с состоянием прогрева — чтобы возобновлять после перезапуска бэкенда
_STATE_PATH = os.path.join(os.path.dirname(__file__), "warmup_state.json")


class _Skip(Exception):
    """Действие нечего делать прямо сейчас (нет каналов/собеседника и т.п.).
    Это НЕ ошибка — цикл просто молча пропускает."""


# --- Вспомогательное ---

def _now_ms() -> int:
    return int(time.time() * 1000)


def _roll(percent: int) -> bool:
    """Бросок «кубика»: True с вероятностью percent (0..100)."""
    return random.randint(1, 100) <= percent


def _record(account_id: str, action: str) -> None:
    event = {"account_id": account_id, "type": action, "at": _now_ms()}
    _events.appendleft(event)
    st = _state.get(account_id)
    if st is not None:
        st["last_action"] = {"type": action, "at": event["at"]}
        st["stats"][action] = st["stats"].get(action, 0) + 1


def _interval_for(intensity: int) -> float:
    """Чем выше интенсивность, тем короче пауза между «онлайнами».
    intensity 1% → ~180с, 100% → ~30с. Плюс случайный разброс ±20%.
    """
    base = 180 - (intensity / 100) * (180 - 30)
    jitter = base * 0.2
    return random.uniform(base - jitter, base + jitter)


# --- Действия прогрева ---

# Кеш списка каналов аккаунта: account_id → (timestamp, [channel_ids])
_channel_cache: dict[str, tuple[float, list[int]]] = {}

# Позитивные реакции для лайков постов
_POSITIVE_REACTIONS = ["❤️", "👍", "🔥", "👏", "😍", "🎉"]


async def _do_online(account_id: str) -> None:
    client = await bot.get_client(account_id)
    await client.invoke(UpdateStatus(offline=False))


async def _get_channels(account_id: str) -> list[int]:
    """Список ID каналов, на которые подписан аккаунт (с кешем на 10 минут)."""
    cached = _channel_cache.get(account_id)
    if cached and time.time() - cached[0] < 600:
        return cached[1]
    client = await bot.get_client(account_id)
    ids: list[int] = []
    async for dialog in client.get_dialogs():
        chat = dialog.chat
        if chat.type and chat.type.name == "CHANNEL":
            ids.append(chat.id)
    _channel_cache[account_id] = (time.time(), ids)
    return ids


async def _do_post_like(account_id: str) -> None:
    client = await bot.get_client(account_id)
    channels = await _get_channels(account_id)
    if not channels:
        raise _Skip("нет каналов")

    channel_id = random.choice(channels)
    posts = []
    async for m in client.get_chat_history(channel_id, limit=20):
        if not getattr(m, "service", False) and not getattr(m, "empty", False):
            posts.append(m)
    if not posts:
        raise _Skip("нет постов")

    post = random.choice(posts)
    # Пробуем разные реакции — у канала могут быть разрешены не все
    for emoji in random.sample(_POSITIVE_REACTIONS, len(_POSITIVE_REACTIONS)):
        try:
            await client.send_reaction(channel_id, post.id, emoji)
            return
        except Exception:
            continue
    raise _Skip("реакции недоступны")


# --- Основной цикл ---

# Реестр аккаунтов для переписки: account_id → {user_id, phone, first_name, authorized}
_registry_cache: tuple[float, dict] | None = None

# Короткие «живые» фразы для переписки между аккаунтами
_CHAT_PHRASES = [
    "привет", "как дела?", "что нового?", "видел новости?", "ага",
    "хорошо", "договорились", "ок", "позже наберу", "спасибо",
    "интересно", "согласен", "да, точно", "как сам?", "норм всё",
    "понял тебя", "сделаю", "ну как там?", "до связи", "плюс",
]


def invalidate_caches(account_ids: list[str] | None = None) -> None:
    """Сбрасывает кеши, чтобы изменения (новые @username/каналы) подхватились
    сразу, без ожидания TTL."""
    global _registry_cache
    _registry_cache = None
    if account_ids is None:
        _channel_cache.clear()
    else:
        for aid in account_ids:
            _channel_cache.pop(aid, None)


async def _get_registry() -> dict:
    """Собирает user_id/телефон каждого авторизованного аккаунта (кеш 5 мин)."""
    global _registry_cache
    if _registry_cache and time.time() - _registry_cache[0] < 300:
        return _registry_cache[1]
    reg: dict[str, dict] = {}
    for acc in config.get_accounts():
        try:
            client = await bot.get_client(acc["id"])
            me = await client.get_me()
            reg[acc["id"]] = {
                "user_id": me.id,
                "phone": me.phone_number,
                "username": me.username or "",
                "first_name": me.first_name or "tg",
                "authorized": True,
            }
        except Exception:
            reg[acc["id"]] = {"authorized": False}
    _registry_cache = (time.time(), reg)
    return reg


async def _do_chat(account_id: str) -> None:
    reg = await _get_registry()
    # Пишем ТОЛЬКО тем, кто сейчас сам в прогреве — невыбранные аккаунты
    # не участвуют в переписке (им не пишут).
    others = [
        aid for aid, info in reg.items()
        if aid != account_id
        and info.get("authorized")
        and _state.get(aid, {}).get("status") == "warming"
    ]
    if not others:
        raise _Skip("нет другого аккаунта в прогреве")

    target_id = random.choice(others)
    target = reg[target_id]
    client = await bot.get_client(account_id)
    text = random.choice(_CHAT_PHRASES)

    # 1) Самый надёжный путь — по @username (работает в обход приватности)
    if target.get("username"):
        await client.send_message(target["username"], text)
        return

    # 2) Если уже виделись раньше — peer есть в кеше
    try:
        await client.resolve_peer(target["user_id"])
        await client.send_message(target["user_id"], text)
        return
    except Exception:
        pass

    # 3) Попытка через импорт контакта по номеру
    #    (сработает, только если у цели «поиск по номеру = Все»)
    if target.get("phone"):
        try:
            await client.import_contacts(
                [InputPhoneContact(phone=target["phone"], first_name=target["first_name"])]
            )
            await client.send_message(target["user_id"], text)
            return
        except Exception:
            pass

    raise _Skip("собеседник недоступен")


async def _do_scroll(account_id: str) -> None:
    """Имитация чтения ленты: открываем случайные чаты, листаем историю,
    помечаем прочитанным."""
    client = await bot.get_client(account_id)
    chats: list[int] = []
    async for dialog in client.get_dialogs(limit=25):
        chats.append(dialog.chat.id)
    if not chats:
        raise _Skip("нет чатов для чтения")

    sample = random.sample(chats, min(len(chats), random.randint(2, 5)))
    for chat_id in sample:
        try:
            # «прокручиваем» немного истории
            async for _ in client.get_chat_history(chat_id, limit=random.randint(5, 15)):
                pass
            await client.read_chat_history(chat_id)
        except Exception:
            continue
        await asyncio.sleep(random.uniform(0.5, 2.0))


# Реализованные действия: ключ настройки → функция
_ACTIONS = [
    ("online", _do_online),
    ("post_like", _do_post_like),
    ("chat", _do_chat),
    ("scroll", _do_scroll),
]


async def _warm_loop(account_id: str, settings: dict) -> None:
    st = _state[account_id]
    try:
        # Сразу обозначаем присутствие
        if int(settings.get("online", 0)) > 0:
            try:
                await _do_online(account_id)
                _record(account_id, "online")
                st["error"] = None
            except _Skip:
                pass
            except Exception as e:  # noqa: BLE001
                st["error"] = str(e)[:160]

        while True:
            intensities = [int(settings.get(key, 0)) for key, _ in _ACTIONS]
            pace = max(intensities) if intensities else 0
            if pace <= 0:
                # Все реализованные действия выключены — просто ждём
                await asyncio.sleep(30)
                continue

            await asyncio.sleep(_interval_for(pace))

            # Каждое действие выполняется с вероятностью своего слайдера
            for action, func in _ACTIONS:
                intensity = int(settings.get(action, 0))
                if intensity > 0 and _roll(intensity):
                    try:
                        await func(account_id)
                        _record(account_id, action)
                        st["error"] = None
                    except _Skip:
                        # нечего делать прямо сейчас — это не ошибка
                        pass
                    except Exception as e:  # noqa: BLE001
                        st["error"] = str(e)[:160]
                    # Небольшая пауза между действиями в одном цикле
                    await asyncio.sleep(random.uniform(2, 6))
    except asyncio.CancelledError:
        raise


# --- Сохранение состояния (для возобновления после перезапуска) ---

def _persist() -> None:
    """Сохраняем список греющихся аккаунтов и их настройки в файл."""
    data = {
        aid: st.get("settings", {})
        for aid, st in _state.items()
        if st.get("status") == "warming"
    }
    try:
        with open(_STATE_PATH, "w", encoding="utf-8") as f:
            json.dump(data, f)
    except Exception:
        pass


async def restore() -> None:
    """При старте бэкенда возобновляем прогрев аккаунтов из файла."""
    if not os.path.exists(_STATE_PATH):
        return
    try:
        with open(_STATE_PATH, encoding="utf-8") as f:
            data = json.load(f)
    except Exception:
        return
    for acc_id, settings in data.items():
        try:
            await start([acc_id], settings, _save=False)
        except Exception:
            pass


# --- Управление ---

async def start(account_ids: list[str], settings: dict, _save: bool = True) -> dict:
    started, skipped = [], []
    for acc_id in account_ids:
        if not await bot.is_authorized(acc_id):
            skipped.append({"account_id": acc_id, "reason": "не авторизован"})
            continue
        # Перезапускаем, если уже шёл
        await _stop_one(acc_id)
        _state[acc_id] = {
            "account_id": acc_id,
            "status": "warming",
            "settings": settings,
            "last_action": None,
            "stats": {},
            "error": None,
            "started_at": _now_ms(),
        }
        _tasks[acc_id] = asyncio.create_task(_warm_loop(acc_id, settings))
        started.append(acc_id)
    if _save:
        _persist()
    return {"started": started, "skipped": skipped}


async def _stop_one(account_id: str) -> None:
    task = _tasks.pop(account_id, None)
    if task is not None:
        task.cancel()
        try:
            await task
        except asyncio.CancelledError:
            pass
    st = _state.get(account_id)
    if st is not None:
        st["status"] = "idle"


async def stop(account_ids: list[str]) -> dict:
    for acc_id in account_ids:
        await _stop_one(acc_id)
    _persist()
    return {"stopped": account_ids}


def get_status() -> list[dict]:
    return list(_state.values())


def get_activity(limit: int = 50) -> list[dict]:
    return list(_events)[:limit]


async def shutdown() -> None:
    for acc_id in list(_tasks.keys()):
        await _stop_one(acc_id)
