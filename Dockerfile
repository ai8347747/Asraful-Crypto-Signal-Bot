FROM node:22-bookworm-slim

# Install Python 3 runtime for the FastAPI / Pandas-TA Quant Microservice
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    python3-venv \
    python3-pip \
    ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Create persistent data directory for 24/7 scanner worker state & Post-Mortems
RUN mkdir -p /data

# Install Python Quant dependencies into .venv (resolved automatically by serverPythonBridge.ts)
COPY python_quant/requirements.txt ./python_quant/requirements.txt
RUN python3 -m venv /app/.venv \
  && /app/.venv/bin/pip install --no-cache-dir -r ./python_quant/requirements.txt

# Install Node.js dependencies (supports both locked npm ci and lockless repo deployments)
COPY package*.json ./
RUN if [ -f package-lock.json ]; then npm ci --no-audit --no-fund; else npm install --no-audit --no-fund; fi

# Copy application source & build Vite SPA bundle
COPY . .
RUN npm run build

ENV PORT=3000 \
    NODE_ENV=production \
    DATA_DIR=/data \
    PYTHON_QUANT_PORT=8001

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["npm", "start"]
