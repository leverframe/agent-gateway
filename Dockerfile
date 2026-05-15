FROM node:20-alpine

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm ci --omit=dev

COPY src ./src

ENV GATEWAY_PORT=3000
ENV GATEWAY_HOST=0.0.0.0

EXPOSE 3000

CMD ["node", "src/index.js"]
