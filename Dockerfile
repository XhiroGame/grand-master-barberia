FROM node:24-slim

WORKDIR /app

# Dependencias del sistema mínimas para certificados HTTPS
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN npm ci

COPY . .

# Compilación de producción
RUN npm run build

# Carpetas persistentes (montar volumen en /app/data y /app/uploads)
RUN mkdir -p /app/data /app/uploads

ENV NODE_ENV=production
ENV PORT=3000

EXPOSE 3000

CMD ["npm", "run", "start"]
