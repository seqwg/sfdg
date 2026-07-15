const path = require("path");
const fs = require("fs");
const ROOT = __dirname;

const isWin = process.platform === "win32";
const PYTHON = path.join(
  ROOT,
  "backend",
  ".venv",
  isWin ? "Scripts/python.exe" : "bin/python"
);

function findNode() {
  if (!isWin) return "node";
  const candidates = [
    path.join(process.env.ProgramFiles || "C:\\Program Files", "nodejs", "node.exe"),
    path.join(process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "nodejs", "node.exe"),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return "node";
}

const NODE = findNode();
const NEXT = path.join(ROOT, "frontend", "node_modules", "next", "dist", "bin", "next");

module.exports = {
  apps: [
    {
      name: "dsh-backend",
      cwd: path.join(ROOT, "backend"),
      script: PYTHON,
      args: "-m uvicorn main:app --host 127.0.0.1 --port 8000",
      interpreter: "none",
      watch: false,
      autorestart: true,
      env: { PYTHONUNBUFFERED: "1", PYTHONUTF8: "1" },
    },
    {
      name: "dsh-frontend",
      cwd: path.join(ROOT, "frontend"),
      script: NEXT,
      args: "dev",
      interpreter: NODE,
      watch: false,
      autorestart: true,
    },
  ],
};
