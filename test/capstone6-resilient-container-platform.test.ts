import * as cdk from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { Capstone6ResilientContainerPlatformStack } from '../lib/capstone6-resilient-container-platform-stack';

describe('Capstone 6 infrastructure', () => {
  const app = new cdk.App();
  const stack = new Capstone6ResilientContainerPlatformStack(
    app,
    'Capstone6TestStack',
  );
  const template = Template.fromStack(stack);

  test('creates the CI/CD pipeline and build project', () => {
    template.resourceCountIs('AWS::CodePipeline::Pipeline', 1);
    template.resourceCountIs('AWS::CodeBuild::Project', 1);
  });

  test('configures GitHub, build, and two ECS deployment actions', () => {
    template.hasResourceProperties('AWS::CodePipeline::Pipeline', {
      Stages: Match.arrayWith([
        {
          Name: 'Source',
          Actions: Match.arrayWith([
            Match.objectLike({
              Name: 'GitHub_Source',
              ActionTypeId: {
                Category: 'Source',
                Owner: 'AWS',
                Provider: 'CodeStarSourceConnection',
                Version: '1',
              },
            }),
          ]),
        },
        {
          Name: 'Build',
          Actions: Match.arrayWith([
            Match.objectLike({
              Name: 'Build_And_Push_Images',
              ActionTypeId: {
                Category: 'Build',
                Owner: 'AWS',
                Provider: 'CodeBuild',
                Version: '1',
              },
            }),
          ]),
        },
        {
          Name: 'Deploy',
          Actions: Match.arrayWith([
            Match.objectLike({ Name: 'Deploy_Web_Service' }),
            Match.objectLike({ Name: 'Deploy_Worker_Service' }),
          ]),
        },
      ]),
    });
  });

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
