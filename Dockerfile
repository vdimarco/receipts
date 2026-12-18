FROM oven/bun:1.4.5
WORKDIR /app
COPY package.json ./
COPY src/ src/
COPY scripts/ scripts/
COPY examples/ examples/
COPY accounts/ accounts/
COPY site/ site/
ENV PORT=8080
EXPOSE 8080
CMD ["bun", "run", "scripts/serve-live.ts"]
