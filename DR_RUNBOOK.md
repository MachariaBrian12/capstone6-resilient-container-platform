# Disaster Recovery Runbook

## Recovery Objectives

- Target RTO: 30 minutes (design objective).
- Target RPO: 5 minutes (design objective).

## Database Recovery

1. Open AWS Backup in us-east-1.
2. Locate capstone6-daily-backup-vault.
3. Select the latest available RDS recovery point.
4. Start a restore to a new database instance.
5. Verify database connectivity and application data.
6. Update application configuration if the restored endpoint changes.

## Application Recovery

1. Check ECS service and task health.
2. Inspect ALB target health.
3. Review CloudWatch logs.
4. Check SQS queue depth and dead-letter queue messages.
5. Redeploy healthy container images if necessary.

## Regional or Website Failure

The S3 static error page is the planned fallback. Route 53 health checks and failover routing still require a domain and hosted zone.

## Evidence

Record backup recovery points, restore results, service health, and screenshots of any failover test. Do not claim a recovery test succeeded until it has been performed.
