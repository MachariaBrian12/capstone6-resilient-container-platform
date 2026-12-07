# Deployment and Verification

## Prerequisites

- AWS CLI configured with the capstone6 profile.
- AWS CDK and Node.js installed.
- Docker Desktop running.

## Local Verification

```bash
npm install
npm run build
npx cdk synth
npm test
```

## AWS Identity

```bash
aws sts get-caller-identity --profile capstone6 --region us-east-1
```

## Deployment Status

The stack has not been deployed. Review the synthesized CloudFormation template, IAM permissions, and estimated AWS costs before requesting deployment approval.

## CI/CD Dependency

The GitHub source integration requires an authorized AWS CodeConnections connection. The current student role does not have the required CodeConnections permissions.
