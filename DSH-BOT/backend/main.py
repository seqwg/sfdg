import asyncio
import random
from contextlib import asynccontextmanager
from fastapi import FastAPI, File, Form, HTTPException, UploadFile, Request
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
import bot
import config
import warming


@asynccontextmanager
async def lifespan(app: FastAPI):
    await bot.startup()
    await warming.restore()
    yield
    await warming.shutdown()
    await bot.shutdown()


app = FastAPI(title="DSH Userbot API", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000"],
    allow_methods=["*"],
    allow_headers=["*"],
    allow_credentials=True,
)

import secrets as _secrets
import hmac as _hmac
import os as _os

PANEL_PASSWORD = _os.getenv("WEB_PASSWORD", "admin")
_PANEL_TOKENS: set[str] = set()

# Paths that don't require auth
_PUBLIC_PATHS = {"/auth/login", "/auth/check"}

@app.middleware("http")
async def panel_auth(request: Request, call_next):
    path = request.url.path
    # OPTIONS (preflight) and public paths are always allowed
    if request.method == "OPTIONS" or path in _PUBLIC_PATHS:
        return await call_next(request)
    # Check Bearer token or cookie
    token = request.headers.get("Authorization", "").removeprefix("Bearer ").strip()
    if not token:
        token = request.cookies.get("panel_token", "")
    if token and token in _PANEL_TOKENS:
        return await call_next(request)
    return JSONResponse(status_code=401, content={"detail": "Не авторизован"})

class LoginRequest(BaseModel):
    password: str

@app.post("/auth/login")
async def panel_login(body: LoginRequest):
    if not _hmac.compare_digest(body.password, PANEL_PASSWORD):
        raise HTTPException(status_code=401, detail="Неверный пароль")
    token = _secrets.token_urlsafe(32)
    _PANEL_TOKENS.add(token)
    resp = JSONResponse({"status": "ok"})
    resp.set_cookie("panel_token", token, httponly=True, samesite="lax", max_age=86400*7)
    return resp

@app.post("/auth/logout")
async def panel_logout(request: Request):
    token = request.headers.get("Authorization", "").removeprefix("Bearer ").strip()
    if not token:
        token = request.cookies.get("panel_token", "")
    _PANEL_TOKENS.discard(token)
    resp = JSONResponse({"status": "ok"})
    resp.delete_cookie("panel_token")
    return resp

@app.get("/auth/check")
async def panel_auth_check(request: Request):
    token = request.headers.get("Authorization", "").removeprefix("Bearer ").strip()
    if not token:
        token = request.cookies.get("panel_token", "")
    if token and token in _PANEL_TOKENS:
        return {"authorized": True}
    return {"authorized": False}


# --- Schemas ---

class AddAccountRequest(BaseModel):
    api_id: int
    api_hash: str
    label: str

class SendCodeRequest(BaseModel):
    phone: str

class SignInRequest(BaseModel):
    phone: str
    code: str

class PasswordRequest(BaseModel):
    password: str

class RenameRequest(BaseModel):
    label: str

class UsernameRequest(BaseModel):
    username: str

class UpdateProfileRequest(BaseModel):
    first_name: str | None = None
    last_name: str | None = None
    bio: str | None = None

class RandomUsernameRequest(BaseModel):
    prefix: str = "user"

class WarmStartRequest(BaseModel):
    account_ids: list[str]
    settings: dict

class WarmStopRequest(BaseModel):
    account_ids: list[str]

class ResetSessionsRequest(BaseModel):
    account_ids: list[str]

class PrivacyRequest(BaseModel):
    account_ids: list[str]

class AutoUsernameRequest(BaseModel):
    account_ids: list[str]
    prefix: str = "user"

class JoinChannelsRequest(BaseModel):
    account_ids: list[str]
    channels: list[str]

class BroadcastRequest(BaseModel):
    account_id: str
    folder_id: int
    channel_id: int
    loop: bool = False
    cycle_delay: int = 0
    delay_min: float = 3
    delay_max: float = 10

class CampaignJoinRequest(BaseModel):
    account_ids: list[str]
    folder_link: str
    source_link: str

class CampaignStartRequest(BaseModel):
    account_ids: list[str]
    folder_title: str
    source_id: int
    loop: bool = False
    cycle_delay: int = 0
    delay_min: float = 3
    delay_max: float = 10


# --- Accounts ---

@app.get("/accounts")
async def list_accounts():
    return await bot.get_accounts_with_status()


@app.post("/accounts", status_code=201)
async def create_account(body: AddAccountRequest):
    try:
        account = await bot.add_account(body.api_id, body.api_hash, body.label)
        return account
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.post("/accounts/reset-sessions")
async def reset_sessions(body: ResetSessionsRequest):
    ok, failed = [], []
    for acc_id in body.account_ids:
        try:
            if await bot.is_authorized(acc_id):
                await bot.reset_authorizations(acc_id)
                ok.append(acc_id)
            else:
                failed.append({"account_id": acc_id, "reason": "не авторизован"})
        except Exception as e:
            failed.append({"account_id": acc_id, "reason": str(e)[:120]})
    return {"ok": ok, "failed": failed}


@app.post("/accounts/privacy")
async def apply_privacy(body: PrivacyRequest):
    ok, failed = [], []
    for acc_id in body.account_ids:
        try:
            if not await bot.is_authorized(acc_id):
                failed.append({"account_id": acc_id, "reason": "не авторизован"})
                continue
            res = await bot.apply_privacy_preset(acc_id)
            if res["applied"] > 0 and not res["failed"]:
                ok.append(acc_id)
            elif res["applied"] > 0:
                failed.append({"account_id": acc_id, "reason": f"частично: {res['applied']} ок, {len(res['failed'])} с ошибкой"})
            else:
                failed.append({"account_id": acc_id, "reason": "; ".join(res["failed"])[:120] or "не применилось"})
        except Exception as e:
            failed.append({"account_id": acc_id, "reason": str(e)[:120]})
    return {"ok": ok, "failed": failed}


@app.post("/accounts/usernames/auto")
async def auto_usernames(body: AutoUsernameRequest):
    results = []
    for acc_id in body.account_ids:
        if not await bot.is_authorized(acc_id):
            results.append({"account_id": acc_id, "status": "error", "detail": "не авторизован"})
            continue
        try:
            r = await bot.ensure_username(acc_id, body.prefix)
            results.append({"account_id": acc_id, **r})
        except Exception as e:
            results.append({"account_id": acc_id, "status": "error", "detail": str(e)[:120]})
    # новые @username — сбрасываем реестр собеседников, чтобы чат увидел их сразу
    warming.invalidate_caches()
    return {"results": results}


@app.post("/accounts/join-channels")
async def join_channels(body: JoinChannelsRequest):
    results = []
    for acc_id in body.account_ids:
        if not await bot.is_authorized(acc_id):
            results.append({"account_id": acc_id, "joined": 0, "failed": [{"channel": "-", "error": "не авторизован"}]})
            continue
        try:
            r = await bot.join_channels(acc_id, body.channels)
            results.append({"account_id": acc_id, "joined": len(r["joined"]), "failed": r["failed"]})
        except Exception as e:
            results.append({"account_id": acc_id, "joined": 0, "failed": [{"channel": "-", "error": str(e)[:80]}]})
    # каналы изменились — сбрасываем кеш, чтобы лайки/скролл увидели их сразу
    warming.invalidate_caches(body.account_ids)
    return {"results": results}


@app.post("/accounts/import", status_code=201)
async def import_account(
    file: UploadFile = File(...),
    api_id: int = Form(...),
    api_hash: str = Form(...),
    label: str = Form(...),
):
    data = await file.read()
    try:
        return await bot.import_session(api_id, api_hash.strip(), label.strip(), data)
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.patch("/accounts/{account_id}")
async def rename_account(account_id: str, body: RenameRequest):
    if not config.rename_account(account_id, body.label.strip()):
        raise HTTPException(status_code=404, detail="Аккаунт не найден")
    return {"status": "ok"}


@app.delete("/accounts/{account_id}", status_code=204)
async def delete_account(account_id: str):
    try:
        await bot.remove_account(account_id)
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


# --- Auth ---

@app.get("/accounts/{account_id}/auth/status")
async def auth_status(account_id: str):
    return {"authorized": await bot.is_authorized(account_id)}


@app.post("/accounts/{account_id}/auth/send-code")
async def send_code(account_id: str, body: SendCodeRequest):
    try:
        await bot.send_code(account_id, body.phone)
        return {"status": "code_sent"}
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.post("/accounts/{account_id}/auth/sign-in")
async def sign_in(account_id: str, body: SignInRequest):
    try:
        return await bot.sign_in(account_id, body.phone, body.code)
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.post("/accounts/{account_id}/auth/check-password")
async def check_password(account_id: str, body: PasswordRequest):
    try:
        return await bot.check_password(account_id, body.password)
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.get("/accounts/{account_id}/auth/login-code")
async def login_code(account_id: str):
    if not await bot.is_authorized(account_id):
        raise HTTPException(status_code=401, detail="Аккаунт не авторизован")
    try:
        return await bot.get_login_code(account_id)
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e)[:120])


# --- Profile ---

@app.get("/accounts/{account_id}/summary")
async def get_summary(account_id: str):
    empty = {"first_name": "", "last_name": "", "username": "", "id": None, "is_premium": False, "photo_b64": None}
    if not await bot.is_authorized(account_id):
        return empty
    try:
        return await bot.get_summary(account_id)
    except Exception:
        return empty


@app.get("/accounts/{account_id}/profile")
async def get_profile(account_id: str):
    if not await bot.is_authorized(account_id):
        raise HTTPException(status_code=401, detail="Аккаунт не авторизован")
    return await bot.get_profile(account_id)


@app.post("/accounts/{account_id}/profile")
async def update_profile(account_id: str, body: UpdateProfileRequest):
    if not await bot.is_authorized(account_id):
        raise HTTPException(status_code=401, detail="Аккаунт не авторизован")
    try:
        return await bot.update_profile(
            account_id, body.first_name, body.last_name, body.bio
        )
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e)[:160])


@app.post("/accounts/{account_id}/username")
async def set_username(account_id: str, body: UsernameRequest):
    if not await bot.is_authorized(account_id):
        raise HTTPException(status_code=401, detail="Аккаунт не авторизован")
    result = await bot.set_username(account_id, body.username)
    if result["status"] == "error":
        raise HTTPException(status_code=400, detail=result["detail"])
    return result


@app.post("/accounts/{account_id}/username/random")
async def set_username_random(account_id: str, body: RandomUsernameRequest):
    if not await bot.is_authorized(account_id):
        raise HTTPException(status_code=401, detail="Аккаунт не авторизован")
    result = await bot.set_username_random(account_id, body.prefix)
    if result["status"] == "error":
        raise HTTPException(status_code=400, detail=result["detail"])
    return result


@app.post("/accounts/avatar")
async def set_avatar(
    file: UploadFile = File(...),
    account_ids: str = Form("all"),
):
    photo_bytes = await file.read()
    if account_ids == "all":
        ids = [a["id"] for a in config.get_accounts()]
    else:
        import json
        ids = json.loads(account_ids)
    return await bot.set_avatar(ids, photo_bytes)


@app.get("/accounts/{account_id}/spamblock")
async def spamblock(account_id: str):
    if not await bot.is_authorized(account_id):
        raise HTTPException(status_code=401, detail="Аккаунт не авторизован")
    return await bot.check_spamblock(account_id)


# --- Data (per account) ---

@app.get("/accounts/{account_id}/folders")
async def get_folders(account_id: str):
    if not await bot.is_authorized(account_id):
        raise HTTPException(status_code=401, detail="Аккаунт не авторизован")
    return await bot.get_folders(account_id)


@app.get("/accounts/{account_id}/preview")
async def preview_message(account_id: str, channel_id: int):
    if not await bot.is_authorized(account_id):
        raise HTTPException(status_code=401, detail="Аккаунт не авторизован")
    return await bot.get_message_preview(account_id, channel_id)


@app.get("/accounts/{account_id}/channels")
async def get_channels(account_id: str):
    if not await bot.is_authorized(account_id):
        raise HTTPException(status_code=401, detail="Аккаунт не авторизован")
    return await bot.get_channels(account_id)


# --- Broadcast ---

@app.post("/broadcast", status_code=202)
async def broadcast(body: BroadcastRequest):
    if not await bot.is_authorized(body.account_id):
        raise HTTPException(status_code=401, detail="Аккаунт не авторизован")
    try:
        task_id = await bot.start_broadcast(
            body.account_id, body.folder_id, body.channel_id,
            body.loop, body.cycle_delay, body.delay_min, body.delay_max
        )
        return {"task_id": task_id}
    except RuntimeError as e:
        raise HTTPException(status_code=409, detail=str(e))


# --- Campaign (рассылка по папке-ссылке несколькими аккаунтами) ---

@app.post("/campaign/join")
async def campaign_join(body: CampaignJoinRequest):
    """Каждый аккаунт вступает в источник и во все группы из папки-ссылки."""
    results = []
    folder_title = ""
    source_id = None
    for acc_id in body.account_ids:
        item = {"account_id": acc_id, "source_ok": False, "joined": 0, "error": None}
        if not await bot.is_authorized(acc_id):
            item["error"] = "не авторизован"
            results.append(item)
            continue
        # 1) источник
        try:
            sid = await bot.join_source(acc_id, body.source_link)
            item["source_ok"] = True
            if source_id is None:
                source_id = sid
        except Exception as e:
            item["error"] = f"источник: {str(e)[:80]}"
        await asyncio.sleep(random.uniform(1.5, 3.0))
        # 2) папка
        try:
            r = await bot.join_chatlist(acc_id, body.folder_link)
            item["joined"] = r["joined"]
            if r.get("title"):
                folder_title = r["title"]
        except Exception as e:
            prev = item["error"]
            msg = f"папка: {str(e)[:80]}"
            item["error"] = f"{prev}; {msg}" if prev else msg
        results.append(item)
        await asyncio.sleep(random.uniform(1.5, 3.0))
    return {"results": results, "folder_title": folder_title, "source_id": source_id}


@app.post("/campaign/start", status_code=202)
async def campaign_start(body: CampaignStartRequest):
    if not body.account_ids:
        raise HTTPException(status_code=400, detail="Не выбраны аккаунты")
    if not body.folder_title:
        raise HTTPException(status_code=400, detail="Сначала выполни вступление (нет названия папки)")
    task_id = await bot.start_campaign(
        body.account_ids, body.folder_title, body.source_id,
        body.loop, body.cycle_delay, body.delay_min, body.delay_max
    )
    return {"task_id": task_id}


# --- Warmup (прогрев) ---

@app.post("/warmup/start")
async def warmup_start(body: WarmStartRequest):
    return await warming.start(body.account_ids, body.settings)


@app.post("/warmup/stop")
async def warmup_stop(body: WarmStopRequest):
    return await warming.stop(body.account_ids)


@app.get("/warmup/status")
async def warmup_status():
    return warming.get_status()


@app.get("/warmup/activity")
async def warmup_activity(limit: int = 50):
    return warming.get_activity(limit)


# --- Tasks ---

@app.get("/tasks")
async def list_tasks():
    return bot.get_tasks()


@app.get("/tasks/{task_id}")
async def get_task(task_id: str):
    task = bot.get_task(task_id)
    if task is None:
        raise HTTPException(status_code=404, detail="Задача не найдена")
    return task


@app.delete("/tasks/{task_id}", status_code=204)
async def cancel_task(task_id: str):
    if not bot.cancel_task(task_id):
        raise HTTPException(status_code=404, detail="Задача не найдена или уже завершена")
