import * as cdk from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { Capstone6ResilientContainerPlatformStack } from '../lib/capstone6-resilient-container-platform-stack';

describe('Capstone 6 infrastructure', () => {
  const app = new cdk.App();
  const stack = new Capstone6ResilientContainerPlatformStack(
    app,
    'Capstone6TestStack',
  );
  const template = Template.fromStack(stack);

  test('creates an orders queue and dead-letter queue', () => {
    template.resourceCountIs('AWS::SQS::Queue', 2);
  });

  test('creates two ECR repositories', () => {
    template.resourceCountIs('AWS::ECR::Repository', 2);
  });

  test('creates web and worker ECS services', () => {
    template.resourceCountIs('AWS::ECS::Service', 2);
  });

  test('creates an Application Load Balancer', () => {
    template.resourceCountIs(
      'AWS::ElasticLoadBalancingV2::LoadBalancer',
      1,
    );
  });

  test('creates a Multi-AZ RDS database', () => {
    template.resourceCountIs('AWS::RDS::DBInstance', 1);
    template.hasResourceProperties('AWS::RDS::DBInstance', {
      MultiAZ: true,
    });
  });

  test('creates an AWS Backup plan', () => {
    template.resourceCountIs('AWS::Backup::BackupPlan', 1);
  });
});
