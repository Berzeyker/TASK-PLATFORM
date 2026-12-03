FROM node:20-alpine
RUN apk add --no-cache openssl
WORKDIR /app
COPY package*.json ./
# npm ci installs exactly what the lockfile pins, so the image and CI cannot drift apart.
RUN npm ci
COPY . .
RUN npm run build
EXPOSE 3000
CMD ["node", "dist/src/server.js"]
