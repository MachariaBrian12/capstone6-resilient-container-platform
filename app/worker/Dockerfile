
# Use Node.js 22 on Alpine Linux
FROM node:22-alpine

# Set the working directory
WORKDIR /app

# Copy dependency files
COPY package*.json ./

# Install production dependencies only
RUN npm ci --omit=dev

# Copy worker application
COPY index.js ./

# Run as a non-root user
USER node

# Start the SQS worker
CMD ["npm", "start"]

