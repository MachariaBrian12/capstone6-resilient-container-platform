# Capstone 6: Resilient Container Platform & CI/CD

## Project Overview

A resilient e-commerce platform built with AWS CDK and TypeScript.

**AWS Region:** us-east-1
**AWS Profile:** capstone6
**GitHub:** https://github.com/MachariaBrian12/capstone6-resilient-container-platform

## AWS Services

- Amazon ECS Fargate across two Availability Zones
- Application Load Balancer
- Amazon ECR for web and worker images
- Amazon SQS with a Dead Letter Queue
- Amazon RDS PostgreSQL Multi-AZ
- Amazon ElastiCache Redis
- AWS Backup daily backup plan
- Amazon CloudWatch logs and scaling metrics
- Amazon S3 static disaster-recovery error page

## Application

- Web API: `app/web/`
- Background worker: `app/worker/`
- Web health endpoint: `/health`
- Web application port: `3000`

## Build and Verify

```bash
npm run build
npx cdk synth
npm test
```

## Deployment Status

Infrastructure has not yet been deployed. CI/CD and Route 53 failover remain pending their required permissions and domain configuration.

## Evidence Required

- [ ] Successful CI/CD pipeline execution
- [ ] ECS services running across two Availability Zones
- [ ] CloudWatch scaling evidence
- [ ] AWS Backup plan and recovery-point evidence
- [ ] Disaster-recovery failover test
