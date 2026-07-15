#!/bin/bash
set -e
ROOT="$(cd "$(dirname "$0")" && pwd)"
VENV="$ROOT/backend/.venv"

echo "→ Проверяем окружение Python..."
if [ ! -f "$VENV/bin/python" ]; then
  echo "  Создаём venv..."
  python3 -m venv "$VENV"
fi
echo "  Устанавливаем зависимости..."
"$VENV/bin/pip" install -r "$ROOT/backend/requirements.txt" -q

# Wrapper-скрипты в домашней папке (без пробелов в пути — иначе PM2 ломается)
cat > "$HOME/dsh-backend.sh" << EOF
#!/bin/bash
cd "$ROOT/backend"
exec "$VENV/bin/python" -m uvicorn main:app --host 127.0.0.1 --port 8000
EOF
chmod +x "$HOME/dsh-backend.sh"

cat > "$HOME/dsh-frontend.sh" << EOF
#!/bin/bash
cd "$ROOT/frontend"
exec npm run dev
EOF
chmod +x "$HOME/dsh-frontend.sh"

echo "→ Останавливаем старые процессы (если есть)..."
pm2 delete dsh-backend dsh-frontend 2>/dev/null || true

echo "→ Запускаем сервисы..."
pm2 start "$HOME/dsh-backend.sh" --name dsh-backend --interpreter bash
pm2 start "$HOME/dsh-frontend.sh" --name dsh-frontend --interpreter bash
pm2 save

echo ""
echo "✓ DSH Userbot запущен"
echo "  Панель: http://localhost:3000"
echo "  Логи:   pm2 logs"
echo "  Стоп:   ./stop.sh"
