import asyncio
import base64
import io
import os
import random
import re
import string
import uuid
from datetime import datetime, timezone
from pyrogram import Client
from pyrogram.errors import FloodWait, SessionPasswordNeeded, UsernameOccupied, UsernameInvalid, UsernameNotModified
from pyrogram.raw.functions.account import CheckUsername, GetPassword, SetPrivacy
from pyrogram.raw.functions.auth import ResetAuthorizations
from pyrogram.raw.functions.chatlists import CheckChatlistInvite, JoinChatlistInvite
from pyrogram.raw.functions.messages import ForwardMessages, GetDialogFilters
from pyrogram.raw.types import (
    InputPrivacyKeyAddedByPhone,
    InputPrivacyKeyChatInvite,
    InputPrivacyKeyForwards,
    InputPrivacyKeyPhoneCall,
    InputPrivacyKeyPhoneNumber,
    InputPrivacyKeyPhoneP2P,
    InputPrivacyKeyProfilePhoto,
    InputPrivacyKeyStatusTimestamp,
    InputPrivacyValueAllowAll,
    InputPrivacyValueAllowContacts,
    InputPrivacyValueDisallowAll,
)
from pyrogram.raw.types import (
    DialogFilter,
    InputPeerChannel,
    InputPeerChat,
    InputPeerUser,
)
import config

# Пул клиентов: account_id → Client
_clients: dict[str, Client] = {}

# Хранение phone_code_hash между шагами авторизации
_code_hashes: dict[str, str] = {}

# Облачный пароль по умолчанию (можно переопределить в .env)
DEFAULT_CLOUD_PASSWORD = os.getenv("DEFAULT_CLOUD_PASSWORD", "zxczxczxc")

# Активные задачи: task_id → dict
_tasks: dict[str, dict] = {}

# Задачи помеченные на остановку
_cancel_requested: set[str] = set()


# --- Client pool ---

def _build_client(account: dict) -> Client:
    return Client(
        name=account["session_name"],
        api_id=account["api_id"],
        api_hash=account["api_hash"],
        no_updates=True,
        workdir=config.SESSION_DIR,
    )


async def get_client(account_id: str) -> Client:
    if account_id not in _clients:
        acc = config.get_account(account_id)
        if acc is None:
            raise ValueError(f"Аккаунт {account_id} не найден")
        _clients[account_id] = _build_client(acc)
    client = _clients[account_id]
    if not client.is_connected:
        await client.connect()
    return client


async def startup() -> None:
    """Подключает всех сохранённых аккаунтов при старте сервера."""
    for acc in config.get_accounts():
        try:
            await get_client(acc["id"])
        except Exception:
            pass
    # Фоном: username + облачный пароль (не блокируя старт)
    asyncio.create_task(_auto_setup_all())


async def shutdown() -> None:
    for client in _clients.values():
        if client.is_connected:
            await client.disconnect()


# --- Account management ---

async def add_account(api_id: int, api_hash: str, label: str) -> dict:
    account = config.add_account(api_id, api_hash, label)
    _clients[account["id"]] = _build_client(account)
    await _clients[account["id"]].connect()
    return account


async def import_session(api_id: int, api_hash: str, label: str, session_bytes: bytes) -> dict:
    """Импорт готового файла сессии (формат Pyrogram .session).

    Сохраняет файл под именем session_<id>.session, подключается и проверяет
    авторизацию. При неудаче откатывает запись и удаляет файл.
    """
    account = config.add_account(api_id, api_hash, label)
    session_path = os.path.join(config.SESSION_DIR, f"{account['session_name']}.session")
    with open(session_path, "wb") as f:
        f.write(session_bytes)

    client = _build_client(account)
    try:
        await client.connect()
        me = await client.get_me()
    except Exception as e:
        try:
            if client.is_connected:
                await client.disconnect()
        except Exception:
            pass
        config.remove_account(account["id"])
        if os.path.exists(session_path):
            os.remove(session_path)
        raise ValueError(
            f"Не удалось загрузить сессию: {e}. "
            f"Убедись, что это файл .session формата Pyrogram и API ID/Hash верные."
        )

    _clients[account["id"]] = client
    await _safe_ensure_username(account["id"])
    await _safe_ensure_cloud_password(account["id"])
    return {**account, "authorized": True, "name": me.first_name or ""}


async def reset_authorizations(account_id: str) -> None:
    """Сбрасывает ВСЕ остальные сессии аккаунта, кроме текущей."""
    client = await get_client(account_id)
    await client.invoke(ResetAuthorizations())


async def apply_privacy_preset(account_id: str) -> dict:
    """Применяет «безопасный» пресет приватности.

    Телефон/заходы/пересылки/P2P → Никто; звонки/приглашения/поиск по
    номеру → только контакты; фото профиля → Все (для естественности).
    Каждый пункт ставится отдельно, чтобы сбой одного не ломал остальные.
    """
    client = await get_client(account_id)
    allow_all = [InputPrivacyValueAllowAll()]
    nobody = [InputPrivacyValueDisallowAll()]
    contacts = [InputPrivacyValueAllowContacts()]
    preset = [
        (InputPrivacyKeyPhoneNumber(), nobody),
        (InputPrivacyKeyStatusTimestamp(), nobody),
        (InputPrivacyKeyForwards(), nobody),
        (InputPrivacyKeyPhoneP2P(), nobody),
        (InputPrivacyKeyPhoneCall(), contacts),
        (InputPrivacyKeyChatInvite(), contacts),
        (InputPrivacyKeyAddedByPhone(), contacts),
        (InputPrivacyKeyProfilePhoto(), allow_all),
    ]
    applied, failed = 0, []
    for key, rules in preset:
        try:
            await client.invoke(SetPrivacy(key=key, rules=rules))
            applied += 1
        except Exception as e:
            failed.append(f"{type(key).__name__}: {str(e)[:60]}")
    return {"applied": applied, "failed": failed}


async def remove_account(account_id: str) -> None:
    if account_id in _clients:
        client = _clients.pop(account_id)
        if client.is_connected:
            await client.disconnect()
    config.remove_account(account_id)
    session_file = os.path.join(config.SESSION_DIR, f"session_{account_id}.session")
    if os.path.exists(session_file):
        os.remove(session_file)


async def get_accounts_with_status() -> list[dict]:
    accounts = []
    for acc in config.get_accounts():
        authorized = await is_authorized(acc["id"])
        accounts.append({**acc, "authorized": authorized})
    return accounts


# --- Auth ---

async def is_authorized(account_id: str) -> bool:
    try:
        client = await get_client(account_id)
        await client.get_me()
        return True
    except Exception:
        return False


async def send_code(account_id: str, phone: str) -> None:
    client = await get_client(account_id)
    sent = await client.send_code(phone)
    _code_hashes[account_id] = sent.phone_code_hash


async def sign_in(account_id: str, phone: str, code: str) -> dict:
    client = await get_client(account_id)
    try:
        user = await client.sign_in(phone, _code_hashes[account_id], code)
        await _safe_ensure_username(account_id)
        await _safe_ensure_cloud_password(account_id)
        return {"status": "ok", "name": user.first_name}
    except SessionPasswordNeeded:
        return {"status": "2fa_required"}


async def check_password(account_id: str, password: str) -> dict:
    client = await get_client(account_id)
    user = await client.check_password(password)
    await _safe_ensure_username(account_id)
    await _safe_ensure_cloud_password(account_id, known_password=password)
    return {"status": "ok", "name": user.first_name}


async def ensure_cloud_password(
    account_id: str, known_password: str | None = None
) -> dict:
    """Ставит облачный пароль DEFAULT_CLOUD_PASSWORD, если его ещё нет.

    known_password — пароль, который только что ввели при входе; если он другой,
    пробуем сменить на дефолтный.
    """
    client = await get_client(account_id)
    r = await client.invoke(GetPassword())

    if not r.has_password:
        await client.enable_cloud_password(DEFAULT_CLOUD_PASSWORD, hint="")
        return {"status": "enabled"}

    if known_password and known_password != DEFAULT_CLOUD_PASSWORD:
        try:
            await client.change_cloud_password(
                known_password, DEFAULT_CLOUD_PASSWORD, new_hint=""
            )
            return {"status": "changed"}
        except Exception as e:
            return {"status": "exists", "detail": str(e)[:80]}

    return {"status": "exists"}


async def _safe_ensure_cloud_password(
    account_id: str, known_password: str | None = None
) -> None:
    try:
        await ensure_cloud_password(account_id, known_password)
    except Exception:
        pass


# Telegram (777000) — сюда приходят коды входа на других устройствах
_TELEGRAM_SERVICE = 777000
_CODE_PATTERNS = [
    re.compile(r"(?:Login code|login code|Код для входа(?: в Telegram)?|Код входа)[:\s]+(\d{5,6})", re.I),
    re.compile(r"(\d{5,6})\s+is your (?:Telegram )?login code", re.I),
    re.compile(r"(?:This is your Telegram login code|Ваш код для входа)[:\s\n]+(\d{5,6})", re.I),
]


def _extract_login_code(text: str) -> str | None:
    for pat in _CODE_PATTERNS:
        m = pat.search(text)
        if m:
            return m.group(1)
    if "code" in text.lower() or "код" in text.lower():
        m = re.search(r"(?<!\d)(\d{5,6})(?!\d)", text)
        if m:
            return m.group(1)
    return None


async def get_login_code(account_id: str, max_age_sec: int = 600) -> dict:
    """Последний код входа из чата Telegram (777000), если пришёл недавно."""
    client = await get_client(account_id)
    now = datetime.now(timezone.utc)
    async for msg in client.get_chat_history(_TELEGRAM_SERVICE, limit=15):
        text = msg.text or msg.caption or ""
        if not text:
            continue
        code = _extract_login_code(text)
        if not code:
            continue
        msg_at = msg.date
        if msg_at.tzinfo is None:
            msg_at = msg_at.replace(tzinfo=timezone.utc)
        age = (now - msg_at).total_seconds()
        if age > max_age_sec:
            continue
        return {
            "found": True,
            "code": code,
            "at": int(msg_at.timestamp() * 1000),
            "text": text[:200],
            "age_sec": int(age),
        }
    return {"found": False, "code": None, "at": None, "text": None, "age_sec": None}


# --- Data ---

async def get_folders(account_id: str) -> list[dict]:
    client = await get_client(account_id)
    raw_filters = await client.invoke(GetDialogFilters())
    return [
        {"id": f.id, "title": f.title}
        for f in raw_filters
        if isinstance(f, DialogFilter)
    ]


async def get_summary(account_id: str) -> dict:
    """Краткий профиль: текстовые поля + маленькое фото (если есть)."""
    client = await get_client(account_id)
    me = await client.get_me()

    photo_b64 = None
    try:
        photos = await client.get_profile_photos("me", limit=1)
        if photos:
            buf = io.BytesIO()
            await client.download_media(photos[0], file_name=buf)
            buf.seek(0)
            photo_b64 = base64.b64encode(buf.read()).decode()
    except Exception:
        pass

    return {
        "first_name": me.first_name or "",
        "last_name": me.last_name or "",
        "username": me.username or "",
        "id": me.id,
        "is_premium": getattr(me, "is_premium", False),
        "photo_b64": photo_b64,
    }


async def get_message_preview(account_id: str, channel_id: int) -> dict:
    client = await get_client(account_id)
    async for msg in client.get_chat_history(channel_id, limit=1):
        return {
            "text": msg.text or msg.caption or "",
            "type": msg.media.value if msg.media else "text",
            "date": msg.date.isoformat() if msg.date else None,
            "message_id": msg.id,
        }
    return {"text": "", "type": "text", "date": None, "message_id": None}


async def join_channels(account_id: str, usernames: list[str]) -> dict:
    """Подписывает аккаунт на список каналов по @username (или ссылке)."""
    client = await get_client(account_id)
    joined, failed = [], []
    for raw in usernames:
        name = raw.strip().lstrip("@")
        if not name:
            continue
        try:
            await client.join_chat(name)
            joined.append(name)
            await asyncio.sleep(random.uniform(1.5, 4.0))
        except Exception as e:
            failed.append({"channel": name, "error": str(e)[:80]})
    return {"joined": joined, "failed": failed}


async def get_channels(account_id: str) -> list[dict]:
    client = await get_client(account_id)
    channels = []
    async for dialog in client.get_dialogs():
        chat = dialog.chat
        if chat.type.name in ("CHANNEL", "SUPERGROUP"):
            channels.append({
                "id": chat.id,
                "title": chat.title,
                "username": chat.username or "",
            })
    return channels


# --- Profile ---

def _estimate_reg_year(user_id: int) -> str:
    """Грубая оценка года регистрации по ID."""
    thresholds = [
        (100_000_000, "~2013"),
        (500_000_000, "~2014–2015"),
        (1_000_000_000, "~2016–2017"),
        (2_000_000_000, "~2018–2019"),
        (3_000_000_000, "~2020"),
        (4_000_000_000, "~2021"),
        (5_000_000_000, "~2022"),
        (6_000_000_000, "~2023"),
        (7_000_000_000, "~2024"),
    ]
    for limit, label in thresholds:
        if user_id < limit:
            return label
    return "~2025+"


async def get_profile(account_id: str) -> dict:
    client = await get_client(account_id)
    me = await client.get_me()

    # Фото профиля → base64
    photo_b64 = None
    try:
        photos = await client.get_profile_photos("me", limit=1)
        if photos:
            buf = io.BytesIO()
            await client.download_media(photos[0], file_name=buf)
            buf.seek(0)
            photo_b64 = base64.b64encode(buf.read()).decode()
    except Exception:
        pass

    # Возраст сессии
    session_path = os.path.join(config.SESSION_DIR, f"{config.get_account(account_id)['session_name']}.session")
    session_age_days = None
    if os.path.exists(session_path):
        mtime = os.path.getmtime(session_path)
        session_age_days = (datetime.now(timezone.utc).timestamp() - mtime) / 86400

    # Био не читаем: get_chat("me") тянет UserFull, который эта версия
    # Pyrogram не парсит (ломает сессию). Установка био работает отдельно.
    return {
        "id": me.id,
        "first_name": me.first_name or "",
        "last_name": me.last_name or "",
        "username": me.username or "",
        "bio": "",
        "phone": me.phone_number or "",
        "photo_b64": photo_b64,
        "estimated_reg": _estimate_reg_year(me.id),
        "session_age_days": round(session_age_days, 1) if session_age_days is not None else None,
        "is_premium": getattr(me, "is_premium", False),
    }


async def update_profile(
    account_id: str,
    first_name: str | None = None,
    last_name: str | None = None,
    bio: str | None = None,
) -> dict:
    """Меняет имя/фамилию/био. Передавай только нужные поля."""
    client = await get_client(account_id)
    kwargs = {}
    if first_name is not None:
        kwargs["first_name"] = first_name
    if last_name is not None:
        kwargs["last_name"] = last_name
    if bio is not None:
        kwargs["bio"] = bio
    if not kwargs:
        return {"status": "ok"}
    await client.update_profile(**kwargs)
    return {"status": "ok"}


async def set_username(account_id: str, username: str) -> dict:
    client = await get_client(account_id)
    try:
        await client.set_username(username or None)
        return {"status": "ok", "username": username}
    except UsernameOccupied:
        return {"status": "error", "detail": "Юзернейм занят"}
    except UsernameInvalid:
        return {"status": "error", "detail": "Юзернейм недопустим (только латиница, цифры, _; 5–32 символа)"}
    except UsernameNotModified:
        return {"status": "ok", "username": username}
    except Exception as e:
        return {"status": "error", "detail": str(e)}


async def ensure_username(account_id: str, prefix: str = "user") -> dict:
    """Выдаёт случайный @username, только если его ещё нет."""
    client = await get_client(account_id)
    me = await client.get_me()
    if me.username:
        return {"status": "exists", "username": me.username}
    return await set_username_random(account_id, prefix)


async def _safe_ensure_username(account_id: str) -> None:
    """Тихо выдаёт username при входе в сессию. Ошибки не пробрасываем."""
    try:
        await ensure_username(account_id)
    except Exception:
        pass


async def _auto_setup_all() -> None:
    """Фоном: username и облачный пароль для всех аккаунтов (с паузами)."""
    for acc in config.get_accounts():
        await _safe_ensure_username(acc["id"])
        await asyncio.sleep(random.uniform(2.0, 4.0))
        await _safe_ensure_cloud_password(acc["id"])
        await asyncio.sleep(random.uniform(2.0, 5.0))


def _sanitize_prefix(prefix: str) -> str:
    """Оставляем только латиницу/цифры/_, иначе username будет невалидным."""
    cleaned = "".join(ch for ch in (prefix or "").lower() if ch.isascii() and (ch.isalnum() or ch == "_"))
    cleaned = cleaned.strip("_")
    return cleaned or "user"


async def set_username_random(account_id: str, prefix: str = "user") -> dict:
    client = await get_client(account_id)
    prefix = _sanitize_prefix(prefix)
    # CheckUsername проверяет доступность БЕЗ изменения — почти не ловит флуд.
    for _ in range(15):
        suffix = "".join(random.choices(string.digits, k=4))
        username = f"{prefix}_{suffix}"
        try:
            available = await client.invoke(CheckUsername(username=username))
        except FloodWait as e:
            return {"status": "error", "detail": f"флуд-лимит, повтор через {e.value} сек"}
        except Exception:
            continue
        if not available:
            continue
        try:
            await client.set_username(username)
            return {"status": "ok", "username": username}
        except (UsernameOccupied, UsernameInvalid):
            continue
        except FloodWait as e:
            return {"status": "error", "detail": f"флуд-лимит, повтор через {e.value} сек"}
        except Exception as e:
            return {"status": "error", "detail": str(e)[:120]}
    return {"status": "error", "detail": "не удалось подобрать свободный юзернейм"}


async def set_avatar(account_ids: list[str], photo_bytes: bytes) -> dict:
    ok, failed = 0, 0
    for acc_id in account_ids:
        try:
            client = await get_client(acc_id)
            buf = io.BytesIO(photo_bytes)
            buf.name = "avatar.jpg"
            await client.set_profile_photo(photo=buf)
            ok += 1
        except Exception:
            failed += 1
    return {"status": "done", "ok": ok, "failed": failed}


async def check_spamblock(account_id: str) -> dict:
    client = await get_client(account_id)
    try:
        await client.send_message("SpamBot", "/start")
        await asyncio.sleep(4)
        msgs = [m async for m in client.get_chat_history("SpamBot", limit=1)]
        if not msgs:
            return {"status": "unknown"}
        text = (msgs[0].text or "").lower()
        clean_keywords = ("no limits", "good news", "не ограничен", "свободен от", "не имеет никаких")
        blocked_keywords = ("limited", "spam", "заблокирован", "ваш аккаунт ограничен", "your account is limited")
        if any(w in text for w in clean_keywords):
            return {"status": "clean"}
        if any(w in text for w in blocked_keywords):
            return {"status": "blocked", "message": msgs[0].text}
        return {"status": "unknown", "message": msgs[0].text}
    except Exception as e:
        return {"status": "error", "detail": str(e)}


# --- Папки-ссылки (chatlist) и источник ---

def _title_text(t) -> str:
    if t is None:
        return ""
    if isinstance(t, str):
        return t
    return getattr(t, "text", "") or ""


def _extract_chatlist_slug(link: str) -> str:
    """Достаёт slug из ссылки t.me/addlist/XXXX."""
    link = (link or "").strip()
    m = re.search(r"addlist/([\w-]+)", link)
    if m:
        return m.group(1)
    return link.rstrip("/").split("/")[-1].lstrip("@")


async def _chatlist_title(client, r) -> str:
    """Название папки из ответа CheckChatlistInvite. Для уже вступивших
    (ChatlistInviteAlready) title отсутствует — достаём его по filter_id из
    списка папок аккаунта."""
    title = _title_text(getattr(r, "title", None))
    if title:
        return title
    filter_id = getattr(r, "filter_id", None)
    if filter_id is not None:
        try:
            raw_filters = await client.invoke(GetDialogFilters())
            for f in raw_filters:
                if isinstance(f, DialogFilter) and f.id == filter_id:
                    return _title_text(f.title)
        except Exception:
            pass
    return ""


async def preview_chatlist(account_id: str, link: str) -> dict:
    """Предпросмотр папки-ссылки: название и сколько чатов внутри."""
    client = await get_client(account_id)
    slug = _extract_chatlist_slug(link)
    r = await client.invoke(CheckChatlistInvite(slug=slug))
    title = await _chatlist_title(client, r)
    peers = getattr(r, "peers", None) or getattr(r, "missing_peers", None) or []
    chats = getattr(r, "chats", []) or []
    titles = [getattr(c, "title", "") or "" for c in chats]
    return {"slug": slug, "title": title, "count": len(peers), "titles": titles[:60]}


async def join_chatlist(account_id: str, link: str) -> dict:
    """Вступает во все чаты из папки-ссылки. Возвращает название папки."""
    client = await get_client(account_id)
    slug = _extract_chatlist_slug(link)
    r = await client.invoke(CheckChatlistInvite(slug=slug))
    title = await _chatlist_title(client, r)
    peers = getattr(r, "peers", None) or getattr(r, "missing_peers", None) or []
    if not peers:
        return {"joined": 0, "title": title, "already": True}
    await client.invoke(JoinChatlistInvite(slug=slug, peers=peers))
    return {"joined": len(peers), "title": title, "already": False}


async def join_source(account_id: str, link: str) -> int:
    """Вступает в канал-источник (приватная ссылка) и возвращает его id."""
    client = await get_client(account_id)
    try:
        chat = await client.join_chat(link.strip())
        return chat.id
    except Exception:
        # Возможно, уже участник — пробуем просто получить чат
        chat = await client.get_chat(link.strip())
        return chat.id


# --- Broadcast ---

async def _get_folder_input_peers(
    account_id: str, folder_id: int
) -> list[InputPeerChannel | InputPeerChat | InputPeerUser]:
    """Возвращает InputPeer объекты из папки — с access_hash, без резолвинга."""
    client = await get_client(account_id)
    raw_filters = await client.invoke(GetDialogFilters())
    for f in raw_filters:
        if isinstance(f, DialogFilter) and f.id == folder_id:
            return [
                p for p in f.include_peers
                if isinstance(p, (InputPeerChannel, InputPeerChat, InputPeerUser))
            ]
    return []


async def _run_cycle(
    task_id: str,
    task: dict,
    client,
    source_peer,
    peers: list,
    source_channel_id: int,
    delay_min: float = 3,
    delay_max: float = 10,
) -> bool:
    """Выполняет один цикл рассылки. Возвращает False если нужно остановиться."""
    last_msg = None
    async for msg in client.get_chat_history(source_channel_id, limit=1):
        last_msg = msg
    if last_msg is None:
        task.update({"status": "error", "detail": "Нет сообщений в канале"})
        return False

    task.update({"sent": 0, "failed": 0, "total": len(peers)})

    for peer in peers:
        if task_id in _cancel_requested:
            return False
        try:
            await client.invoke(
                ForwardMessages(
                    from_peer=source_peer,
                    id=[last_msg.id],
                    to_peer=peer,
                    random_id=[random.randint(0, 2**63 - 1)],
                    silent=True,
                    drop_author=False,
                )
            )
            task["sent"] += 1
        except Exception as e:
            task["failed"] += 1
            task.setdefault("error_list", []).append({
                "peer_id": getattr(peer, "channel_id", None)
                           or getattr(peer, "chat_id", None)
                           or getattr(peer, "user_id", None),
                "error": str(e)[:120],
            })
        await asyncio.sleep(random.uniform(delay_min, delay_max))

    task["cycles"] = task.get("cycles", 0) + 1
    return True


async def _broadcast_task(
    task_id: str,
    account_id: str,
    folder_id: int,
    source_channel_id: int,
    loop: bool = False,
    cycle_delay: int = 0,
    delay_min: float = 3,
    delay_max: float = 10,
) -> None:
    task = _tasks[task_id]
    try:
        client = await get_client(account_id)
        source_peer = await client.resolve_peer(source_channel_id)
        peers = await _get_folder_input_peers(account_id, folder_id)

        if not peers:
            task.update({"status": "error", "detail": "Папка пуста или не найдена"})
            return

        while True:
            task["error_list"] = []
            ok = await _run_cycle(
                task_id, task, client, source_peer, peers,
                source_channel_id, delay_min, delay_max
            )
            if not ok or not loop or task_id in _cancel_requested:
                break
            if cycle_delay > 0:
                task["status"] = "waiting"
                await asyncio.sleep(cycle_delay)
                task["status"] = "running"
            if task_id in _cancel_requested:
                break

        if task_id in _cancel_requested:
            _cancel_requested.discard(task_id)
            task["status"] = "stopped"
        elif task.get("status") != "error":
            task["status"] = "done"

    except Exception as e:
        task.update({"status": "error", "detail": str(e)})


def get_tasks() -> list[dict]:
    return list(_tasks.values())


def get_task(task_id: str) -> dict | None:
    return _tasks.get(task_id)


def _has_running_task(account_id: str) -> bool:
    return any(
        t["account_id"] == account_id and t["status"] == "running"
        for t in _tasks.values()
    )


def cancel_task(task_id: str) -> bool:
    if task_id not in _tasks:
        return False
    if _tasks[task_id]["status"] != "running":
        return False
    _cancel_requested.add(task_id)
    return True


async def start_broadcast(
    account_id: str,
    folder_id: int,
    channel_id: int,
    loop: bool = False,
    cycle_delay: int = 0,
    delay_min: float = 3,
    delay_max: float = 10,
) -> str:
    if _has_running_task(account_id):
        raise RuntimeError("У этого аккаунта уже есть активная задача")
    task_id = f"task_{uuid.uuid4().hex[:8]}"
    _tasks[task_id] = {
        "id": task_id,
        "account_id": account_id,
        "status": "running",
        "loop": loop,
        "cycle_delay": cycle_delay,
        "delay_min": delay_min,
        "delay_max": delay_max,
        "cycles": 0,
        "sent": 0,
        "failed": 0,
        "total": 0,
        "detail": None,
        "error_list": [],
    }
    asyncio.create_task(
        _broadcast_task(task_id, account_id, folder_id, channel_id, loop, cycle_delay, delay_min, delay_max)
    )
    return task_id


# --- Кампания: рассылка по кругу несколькими аккаунтами ---

def _peer_key(p) -> int | None:
    return (
        getattr(p, "channel_id", None)
        or getattr(p, "chat_id", None)
        or getattr(p, "user_id", None)
    )


async def _find_folder_id_by_title(account_id: str, title: str) -> int | None:
    client = await get_client(account_id)
    raw_filters = await client.invoke(GetDialogFilters())
    for f in raw_filters:
        if isinstance(f, DialogFilter) and _title_text(f.title) == title:
            return f.id
    return None


async def _campaign_task(
    task_id: str,
    account_ids: list[str],
    folder_title: str,
    source_id: int,
    loop: bool,
    cycle_delay: int,
    delay_min: float,
    delay_max: float,
) -> None:
    task = _tasks[task_id]
    try:
        # Готовим участников: у каждого свои InputPeer'ы (свой access_hash)
        members = []
        last_msg_id = None
        for acc_id in account_ids:
            client = await get_client(acc_id)
            fid = await _find_folder_id_by_title(acc_id, folder_title)
            peers = await _get_folder_input_peers(acc_id, fid) if fid else []
            try:
                source_peer = await client.resolve_peer(source_id)
            except Exception:
                source_peer = None
            if last_msg_id is None and source_peer is not None:
                async for m in client.get_chat_history(source_id, limit=1):
                    last_msg_id = m.id
            members.append({
                "acc_id": acc_id,
                "client": client,
                "peers": {_peer_key(p): p for p in peers},
                "source": source_peer,
            })

        if last_msg_id is None:
            task.update({"status": "error", "detail": "Нет сообщения в источнике или аккаунты не вступили"})
            return

        # Объединённый список групп (по ключу peer'а)
        all_keys: list[int] = []
        seen: set[int] = set()
        for mem in members:
            for k in mem["peers"]:
                if k is not None and k not in seen:
                    seen.add(k)
                    all_keys.append(k)
        if not all_keys:
            task.update({"status": "error", "detail": "Папка пуста или аккаунты не вступили в группы"})
            return

        n = len(members)
        while True:
            task["error_list"] = []
            task.update({"sent": 0, "failed": 0, "total": len(all_keys)})
            for i, key in enumerate(all_keys):
                if task_id in _cancel_requested:
                    break
                # По кругу выбираем аккаунт; если у него нет этой группы — берём следующего
                assigned = None
                for off in range(n):
                    mem = members[(i + off) % n]
                    if key in mem["peers"] and mem["source"] is not None:
                        assigned = mem
                        break
                if assigned is None:
                    task["failed"] += 1
                    continue
                try:
                    await assigned["client"].invoke(
                        ForwardMessages(
                            from_peer=assigned["source"],
                            id=[last_msg_id],
                            to_peer=assigned["peers"][key],
                            random_id=[random.randint(0, 2**63 - 1)],
                            silent=True,
                            drop_author=False,
                        )
                    )
                    task["sent"] += 1
                except Exception as e:
                    task["failed"] += 1
                    task.setdefault("error_list", []).append({
                        "peer_id": key,
                        "error": f"{assigned['acc_id']}: {str(e)[:100]}",
                    })
                await asyncio.sleep(random.uniform(delay_min, delay_max))

            task["cycles"] = task.get("cycles", 0) + 1
            if not loop or task_id in _cancel_requested:
                break
            if cycle_delay > 0:
                task["status"] = "waiting"
                await asyncio.sleep(cycle_delay)
                task["status"] = "running"

        if task_id in _cancel_requested:
            _cancel_requested.discard(task_id)
            task["status"] = "stopped"
        elif task.get("status") != "error":
            task["status"] = "done"

    except Exception as e:
        task.update({"status": "error", "detail": str(e)[:160]})


async def start_campaign(
    account_ids: list[str],
    folder_title: str,
    source_id: int,
    loop: bool = False,
    cycle_delay: int = 0,
    delay_min: float = 3,
    delay_max: float = 10,
) -> str:
    task_id = f"task_{uuid.uuid4().hex[:8]}"
    _tasks[task_id] = {
        "id": task_id,
        "account_id": f"Кампания · {len(account_ids)} акк.",
        "status": "running",
        "loop": loop,
        "cycle_delay": cycle_delay,
        "delay_min": delay_min,
        "delay_max": delay_max,
        "cycles": 0,
        "sent": 0,
        "failed": 0,
        "total": 0,
        "detail": None,
        "error_list": [],
    }
    asyncio.create_task(
        _campaign_task(task_id, account_ids, folder_title, source_id, loop, cycle_delay, delay_min, delay_max)
    )
    return task_id
