# Estágio 1: Build do Frontend (BD-Perfect - variáveis VITE_* congeladas no build time)
FROM node:20-alpine AS builder
WORKDIR /app

ARG VITE_SUPABASE_URL
ARG VITE_SUPABASE_ANON_KEY
ARG VITE_CRM_URL=https://crm.hpacademy.com.br
ARG VITE_HUB_URL=https://hub.hpacademy.com.br
ARG VITE_SSO_COOKIE_DOMAIN=.hpacademy.com.br

ENV VITE_SUPABASE_URL=$VITE_SUPABASE_URL
ENV VITE_SUPABASE_ANON_KEY=$VITE_SUPABASE_ANON_KEY
ENV VITE_CRM_URL=$VITE_CRM_URL
ENV VITE_HUB_URL=$VITE_HUB_URL
ENV VITE_SSO_COOKIE_DOMAIN=$VITE_SSO_COOKIE_DOMAIN

COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run build

# Estágio 2: Servidor Node.js leve (serve dist/ + API segura OpenRouter/Evolution/Asaas/SMTP)
FROM node:20-alpine
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000

COPY --from=builder /app/package*.json ./
RUN npm ci --omit=dev

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/server.js ./server.js

EXPOSE 3000
CMD ["node", "server.js"]
