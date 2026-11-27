FROM node:24-slim

WORKDIR /app

# Dependencias del sistema para HTTPS y paquetes de Git
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates git && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN npm ci

COPY . .

# Crear carpetas persistentes antes del build
RUN mkdir -p /app/data /app/uploads

# Compilación de producción usando SQLite en memoria para que los workers paralelos de Next.js no bloqueen el archivo
RUN BARBERIA_DB_PATH=:memory: npm run build

ENV NODE_ENV=production
ENV TZ=America/Bogota
ENV HOSTNAME=0.0.0.0
ENV PORT=3000

EXPOSE 3000

CMD ["sh", "-c", "npx next start -H 0.0.0.0 -p ${PORT:-3000}"]
