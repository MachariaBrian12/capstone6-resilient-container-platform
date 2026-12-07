# Architecture Design

## High Availability

The platform uses an Amazon VPC spanning two Availability Zones. The Application Load Balancer distributes incoming HTTP traffic to ECS Fargate web tasks in private subnets.

## Application Flow

1. Customers access the application through the ALB.
2. The web service processes requests.
3. Orders are sent asynchronously to Amazon SQS.
4. Fargate worker tasks consume and process queued orders.
5. PostgreSQL stores application data.
6. Redis caches frequently accessed data.

## Resilience

- RDS PostgreSQL uses Multi-AZ deployment.
- SQS uses a dead-letter queue for repeatedly failed messages.
- ECS deployment circuit breakers enable rollback.
- AWS Backup protects the database.
- S3 hosts a static disaster-recovery error page.

## Scaling

- Web tasks scale using CPU and ALB request metrics.
- Worker tasks scale using SQS queue depth.

## Observability

CloudWatch collects application logs and ECS metrics.

## Architecture diagram

```mermaid
flowchart TD
    U[Customers] --> ALB[Application Load Balancer]
    ALB --> WEB[ECS Fargate Web Service]
    WEB --> RDS[(RDS PostgreSQL Multi-AZ)]
    WEB --> REDIS[(ElastiCache Redis)]
    WEB --> SQS[SQS Orders Queue]
    SQS --> WORKER[ECS Fargate Worker Service]
    WORKER --> RDS
    ECR[ECR Web and Worker Images] --> ECS[ECS Cluster]
    ECS --> WEB
    ECS --> WORKER
    BACKUP[AWS Backup] --> RDS
    CW[CloudWatch Monitoring] --> ECS
    S3[S3 Static Failover Page]
