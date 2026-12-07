const {
  SQSClient,
  ReceiveMessageCommand,
  DeleteMessageCommand,
} = require("@aws-sdk/client-sqs");
const { Pool } = require("pg");

const REGION = process.env.AWS_REGION || "us-east-1";
const QUEUE_URL = process.env.QUEUE_URL;

if (!QUEUE_URL || !process.env.DB_HOST) {
  console.error("QUEUE_URL and DB_HOST environment variables are required.");
  process.exit(1);
}

const sqs = new SQSClient({ region: REGION });

const dbPool = new Pool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT || 5432),
  database: process.env.DB_NAME || "capstone6",
  user: process.env.DB_USERNAME,
  password: process.env.DB_PASSWORD,
  ssl: { rejectUnauthorized: false },
  connectionTimeoutMillis: 5000,
  max: 10,
});

let isRunning = true;

async function initializeDatabase() {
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

  console.log("Worker connected to PostgreSQL.");
}

async function processOrder(order) {
  console.log(`Processing order: ${order.orderId}`);

  const processingResult = await dbPool.query(
    `UPDATE orders
     SET status = $1, updated_at = NOW()
     WHERE order_id = $2`,
    ["PROCESSING", order.orderId]
  );

  if (processingResult.rowCount === 0) {
    throw new Error(`Order ${order.orderId} does not exist in PostgreSQL`);
  }

  // Simulate order fulfilment.
  await new Promise((resolve) => setTimeout(resolve, 2000));

  await dbPool.query(
    `UPDATE orders
     SET status = $1, updated_at = NOW()
     WHERE order_id = $2`,
    ["COMPLETED", order.orderId]
  );

  console.log(`Successfully completed order: ${order.orderId}`);
}

async function pollQueue() {
  console.log("SQS worker started.");
  console.log(`AWS Region: ${REGION}`);

  while (isRunning) {
    try {
      const response = await sqs.send(
        new ReceiveMessageCommand({
          QueueUrl: QUEUE_URL,
          MaxNumberOfMessages: 1,
          WaitTimeSeconds: 20,
          VisibilityTimeout: 60,
          AttributeNames: ["ApproximateReceiveCount"],
        })
      );

      const messages = response.Messages || [];

      for (const message of messages) {
        if (!isRunning) break;

        try {
          const order = JSON.parse(message.Body);

          if (!order.orderId || !order.customerId) {
            throw new Error("Invalid order message");
          }

          await processOrder(order);

          await sqs.send(
            new DeleteMessageCommand({
              QueueUrl: QUEUE_URL,
              ReceiptHandle: message.ReceiptHandle,
            })
          );

          console.log(`Deleted processed message: ${order.orderId}`);
        } catch (error) {
          console.error("Order processing failed:", error.message);
          console.error("Message will become visible again for retry.");
        }
      }
    } catch (error) {
      console.error("SQS polling error:", error.message);
      await new Promise((resolve) => setTimeout(resolve, 5000));
    }
  }

  console.log("SQS worker stopped.");
}

async function shutdown() {
  console.log("Received shutdown signal.");
  isRunning = false;

  await dbPool.end().catch(() => {});
  process.exit(0);
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

async function start() {
  try {
    await initializeDatabase();
    await pollQueue();
  } catch (error) {
    console.error("Worker startup failed:", error);
    process.exitCode = 1;
    await dbPool.end().catch(() => {});
  }
}

start();
