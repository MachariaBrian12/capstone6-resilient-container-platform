
# Use Node.js 22 on Alpine Linux
FROM node:22-alpine

# Set the working directory inside the container
WORKDIR /app

# Copy dependency files first
COPY package*.json ./

# Install production dependencies only
RUN npm ci --omit=dev

# Copy application source code
COPY index.js ./

# Run the application as a non-root user
USER node

# The web application listens on port 3000
EXPOSE 3000

# Start the web application
CMD ["npm", "start"]

