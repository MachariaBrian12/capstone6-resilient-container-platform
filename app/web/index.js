const express = require("express");
const { randomUUID } = require("crypto");
const {
  SQSClient,
  SendMessageCommand,
} = require("@aws-sdk/client-sqs");
const { Pool } = require("pg");
const redis = require("redis");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());

const REGION = process.env.AWS_REGION || "us-east-1";
const QUEUE_URL = process.env.QUEUE_URL;
const REDIS_URL = process.env.REDIS_URL;

const sqs = new SQSClient({ region: REGION });

const dbPool = process.env.DB_HOST
  ? new Pool({
      host: process.env.DB_HOST,
      port: Number(process.env.DB_PORT || 5432),
      database: process.env.DB_NAME || "capstone6",
      user: process.env.DB_USERNAME,
      password: process.env.DB_PASSWORD,
      ssl: { rejectUnauthorized: false },
      connectionTimeoutMillis: 5000,
      max: 10,
    })
  : null;

const redisClient = REDIS_URL
  ? redis.createClient({
      url: REDIS_URL,
      socket: { reconnectStrategy: false },
    })
  : null;

if (redisClient) {
  redisClient.on("error", (error) => {
    console.error("Redis unavailable:", error.message);
  });

  redisClient.connect()
    .then(() => console.log("Redis connected successfully"))
    .catch((error) => {
      console.error("Redis connection failed:", error.message);
    });
} else {
  console.log("REDIS_URL not configured. Using application fallback.");
}

const products = [
  { id: 1, name: "Laptop", price: 850 },
  { id: 2, name: "Smartphone", price: 500 },
  { id: 3, name: "Headphones", price: 80 },
];

async function initializeDatabase() {
  if (!dbPool) {
    console.log("DB_HOST not configured. Database features disabled.");
    return;
  }

  await dbPool.query(`
    CREATE TABLE IF NOT EXISTS orders (
      order_id UUID PRIMARY KEY,
      customer_id TEXT NOT NULL,
      items JSONB NOT NULL,
      status VARCHAR(40) NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  console.log("PostgreSQL connected and orders table verified.");
}

app.get("/", (req, res) => {
  res.json({
    message: "Welcome to Capstone 6 E-Commerce Platform",
    status: "running",
    region: REGION,
  });
});

app.get("/health", (req, res) => {
  res.status(200).json({ status: "healthy" });
});

app.post("/orders", async (req, res) => {
  try {
    const { customerId, items } = req.body;

    if (!customerId || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({
        error: "customerId and a non-empty items array are required",
      });
    }

    if (!QUEUE_URL || !dbPool) {
      return res.status(503).json({
        error: "Order database or queue is not configured",
      });
    }

    const order = {
      orderId: randomUUID(),
      customerId,
      items,
      status: "PENDING",
      createdAt: new Date().toISOString(),
    };

    // Save the order first so the worker can find it.
    await dbPool.query(
      `INSERT INTO orders
        (order_id, customer_id, items, status)
       VALUES ($1, $2, $3, $4)`,
      [order.orderId, customerId, JSON.stringify(items), "PENDING"]
    );

    try {
      await sqs.send(
        new SendMessageCommand({
          QueueUrl: QUEUE_URL,
          MessageBody: JSON.stringify(order),
        })
      );
    } catch (queueError) {
      await dbPool.query(
        `UPDATE orders
         SET status = $1, updated_at = NOW()
         WHERE order_id = $2`,
        ["SUBMISSION_FAILED", order.orderId]
      );

      throw queueError;
    }

    return res.status(202).json({
      message: "Order accepted for processing",
      order,
    });
  } catch (error) {
    console.error("Order submission failed:", error.message);

    return res.status(500).json({
      error: "Unable to submit order",
    });
  }
});

app.get("/orders/:orderId", async (req, res) => {
  if (!dbPool) {
    return res.status(503).json({
      error: "Database is not configured",
    });
  }

  try {
    const result = await dbPool.query(
      `SELECT order_id, customer_id, items, status,
              created_at, updated_at
       FROM orders
       WHERE order_id = $1`,
      [req.params.orderId]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({ error: "Order not found" });
    }

    return res.json({ order: result.rows[0] });
  } catch (error) {
    console.error("Order lookup failed:", error.message);
    return res.status(500).json({ error: "Unable to retrieve order" });
  }
});

app.get("/products", async (req, res) => {
  const cacheKey = "products";

  if (redisClient && redisClient.isReady) {
    try {
      const cachedProducts = await redisClient.get(cacheKey);

      if (cachedProducts) {
        return res.json({
          source: "redis-cache",
          products: JSON.parse(cachedProducts),
        });
      }

      await redisClient.setEx(
        cacheKey,
        60,
        JSON.stringify(products)
      );

      return res.json({
        source: "application",
        products,
      });
    } catch (error) {
      console.error("Redis operation failed:", error.message);
    }
  }

  return res.json({
    source: "application-fallback",
    products,
  });
});

async function start() {
  try {
    await initializeDatabase();

    app.listen(PORT, "0.0.0.0", () => {
      console.log(`Web application running on port ${PORT}`);
    });
  } catch (error) {
    console.error("Web application startup failed:", error);
    process.exit(1);
  }
}

async function shutdown() {
  console.log("Shutting down web application...");

  if (redisClient && redisClient.isOpen) {
    await redisClient.quit().catch(() => {});
  }

  if (dbPool) {
    await dbPool.end().catch(() => {});
  }

  process.exit(0);
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

start();
