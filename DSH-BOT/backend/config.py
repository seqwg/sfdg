import json
import os
import uuid
from dotenv import load_dotenv

load_dotenv(dotenv_path=os.path.join(os.path.dirname(__file__), "../.env"))

SESSION_DIR = os.path.dirname(__file__)
_USERDATA_PATH = os.path.join(SESSION_DIR, "userdata.json")


def _load() -> dict:
    if not os.path.exists(_USERDATA_PATH):
        return {"accounts": []}
    with open(_USERDATA_PATH, encoding="utf-8") as f:
        data = json.load(f)
    # Миграция со старого формата (single account)
    if "accounts" not in data:
        return {"accounts": []}
    return data


def _save(data: dict) -> None:
    with open(_USERDATA_PATH, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2, ensure_ascii=False)


def get_accounts() -> list[dict]:
    return _load().get("accounts", [])


def get_account(account_id: str) -> dict | None:
    return next((a for a in get_accounts() if a["id"] == account_id), None)


def add_account(api_id: int, api_hash: str, label: str) -> dict:
    data = _load()
    acc_id = f"acc_{uuid.uuid4().hex[:8]}"
    account = {
        "id": acc_id,
        "label": label,
        "api_id": api_id,
        "api_hash": api_hash,
        "session_name": f"session_{acc_id}",
    }
    data["accounts"].append(account)
    _save(data)
    return account


def rename_account(account_id: str, label: str) -> bool:
    data = _load()
    for acc in data["accounts"]:
        if acc["id"] == account_id:
            acc["label"] = label
            _save(data)
            return True
    return False


def remove_account(account_id: str) -> bool:
    data = _load()
    before = len(data["accounts"])
    data["accounts"] = [a for a in data["accounts"] if a["id"] != account_id]
    if len(data["accounts"]) == before:
        return False
    _save(data)
    return True
