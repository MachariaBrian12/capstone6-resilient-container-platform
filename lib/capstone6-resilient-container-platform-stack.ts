import * as cdk from 'aws-cdk-lib/core';
import { Construct } from 'constructs';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as sqs from 'aws-cdk-lib/aws-sqs';
import * as ecr from 'aws-cdk-lib/aws-ecr';
import * as ecs from 'aws-cdk-lib/aws-ecs';
import * as elbv2 from 'aws-cdk-lib/aws-elasticloadbalancingv2';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as rds from 'aws-cdk-lib/aws-rds';
import * as elasticache from 'aws-cdk-lib/aws-elasticache';
import * as backup from 'aws-cdk-lib/aws-backup';
import * as events from 'aws-cdk-lib/aws-events';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as s3deploy from 'aws-cdk-lib/aws-s3-deployment';
import { Capstone6Pipeline } from '../pipeline/capstone6-pipeline';

export class Capstone6ResilientContainerPlatformStack extends cdk.Stack {
  public get availabilityZones(): string[] {
    return ['us-east-1a', 'us-east-1b'];
  }

  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    const githubConnectionArn = new cdk.CfnParameter(
      this,
      'GitHubConnectionArn',
      {
        type: 'String',
        description: 'ARN of the authorized GitHub CodeConnections connection',
      },
    );


    // --------------------------------------------------
    // NETWORK: TWO AVAILABILITY ZONES
    // --------------------------------------------------

    const vpc = new ec2.Vpc(this, 'Capstone6Vpc', {
      vpcName: 'capstone6-resilient-vpc',
      availabilityZones: ['us-east-1a', 'us-east-1b'],
      natGateways: 2,
      subnetConfiguration: [
        {
          name: 'public',
          subnetType: ec2.SubnetType.PUBLIC,
          cidrMask: 24,
        },
        {
          name: 'private',
          subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS,
          cidrMask: 24,
        },
      ],
    });

    // --------------------------------------------------
    // SQS: ORDER QUEUE AND DEAD-LETTER QUEUE
    // --------------------------------------------------

    const orderDeadLetterQueue = new sqs.Queue(
      this,
      'OrderDeadLetterQueue',
      {
        queueName: 'capstone6-orders-dlq',
        encryption: sqs.QueueEncryption.SQS_MANAGED,
        retentionPeriod: cdk.Duration.days(14),
      }
    );

    const orderQueue = new sqs.Queue(this, 'OrderQueue', {
      queueName: 'capstone6-orders',
      encryption: sqs.QueueEncryption.SQS_MANAGED,
      retentionPeriod: cdk.Duration.days(4),
      visibilityTimeout: cdk.Duration.seconds(60),
      deadLetterQueue: {
        queue: orderDeadLetterQueue,
        maxReceiveCount: 5,
      },
    });

    // --------------------------------------------------
    // ECR: WEB AND WORKER REPOSITORIES
    // --------------------------------------------------

    const webRepository = new ecr.Repository(this, 'WebRepository', {
      repositoryName: 'capstone6-web',
      imageScanOnPush: true,
      imageTagMutability: ecr.TagMutability.IMMUTABLE,
      lifecycleRules: [
        {
          maxImageCount: 10,
          description: 'Keep the 10 most recent web images',
        },
      ],
    });

    const workerRepository = new ecr.Repository(this, 'WorkerRepository', {
      repositoryName: 'capstone6-worker',
      imageScanOnPush: true,
      imageTagMutability: ecr.TagMutability.IMMUTABLE,
      lifecycleRules: [
        {
          maxImageCount: 10,
          description: 'Keep the 10 most recent worker images',
        },
      ],
    });

    // --------------------------------------------------
    // ECS CLUSTER
    // --------------------------------------------------

    const cluster = new ecs.Cluster(this, 'Capstone6EcsCluster', {
      clusterName: 'capstone6-resilient-cluster',
      vpc,
      containerInsights: true,
    });

    // --------------------------------------------------
    // CLOUDWATCH LOG GROUPS
    // --------------------------------------------------

    const webLogGroup = new logs.LogGroup(this, 'WebLogGroup', {
      logGroupName: '/capstone6/ecs/web',
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const workerLogGroup = new logs.LogGroup(this, 'WorkerLogGroup', {
      logGroupName: '/capstone6/ecs/worker',
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    // --------------------------------------------------
    // SECURITY GROUPS
    // --------------------------------------------------

    const loadBalancerSecurityGroup = new ec2.SecurityGroup(
      this,
      'LoadBalancerSecurityGroup',
      {
        vpc,
        description: 'Allow HTTP traffic to the Capstone 6 ALB',
        allowAllOutbound: true,
      }
    );

    loadBalancerSecurityGroup.addIngressRule(
      ec2.Peer.anyIpv4(),
      ec2.Port.tcp(80),
      'Allow HTTP traffic'
    );

    const webTaskSecurityGroup = new ec2.SecurityGroup(
      this,
      'WebTaskSecurityGroup',
      {
        vpc,
        description: 'Allow web traffic only from the ALB',
        allowAllOutbound: true,
      }
    );

    webTaskSecurityGroup.addIngressRule(
      loadBalancerSecurityGroup,
      ec2.Port.tcp(3000),
      'Allow traffic from the ALB'
    );

    const workerTaskSecurityGroup = new ec2.SecurityGroup(
      this,
      'WorkerTaskSecurityGroup',
      {
        vpc,
        description: 'Security group for SQS worker tasks',
        allowAllOutbound: true,
      }
    );

    const databaseSecurityGroup = new ec2.SecurityGroup(
      this,
      'DatabaseSecurityGroup',
      {
        vpc,
        description: 'Allow PostgreSQL only from application tasks',
        allowAllOutbound: true,
      }
    );

    databaseSecurityGroup.addIngressRule(
      webTaskSecurityGroup,
      ec2.Port.tcp(5432),
      'Allow PostgreSQL from web tasks'
    );

    databaseSecurityGroup.addIngressRule(
      workerTaskSecurityGroup,
      ec2.Port.tcp(5432),
      'Allow PostgreSQL from worker tasks'
    );

    const redisSecurityGroup = new ec2.SecurityGroup(
      this,
      'RedisSecurityGroup',
      {
        vpc,
        description: 'Allow Redis only from web tasks',
        allowAllOutbound: true,
      }
    );

    redisSecurityGroup.addIngressRule(
      webTaskSecurityGroup,
      ec2.Port.tcp(6379),
      'Allow Redis from web tasks'
    );

    // --------------------------------------------------
    // RDS: ENCRYPTED POSTGRESQL MULTI-AZ DATABASE
    // --------------------------------------------------

    const database = new rds.DatabaseInstance(
      this,
      'Capstone6Database',
      {
        instanceIdentifier: 'capstone6-postgres',
        engine: rds.DatabaseInstanceEngine.postgres({
          version: rds.PostgresEngineVersion.VER_16_13,
        }),
        credentials: rds.Credentials.fromGeneratedSecret(
          'postgres',
          {
            secretName: 'capstone6/database/credentials',
          }
        ),
        databaseName: 'capstone6',
        instanceType: ec2.InstanceType.of(
          ec2.InstanceClass.T3,
          ec2.InstanceSize.MICRO
        ),
        vpc,
        vpcSubnets: {
          subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS,
        },
        securityGroups: [databaseSecurityGroup],
        multiAz: true,
        allocatedStorage: 20,
        storageEncrypted: true,
        backupRetention: cdk.Duration.days(7),
        deleteAutomatedBackups: true,
        deletionProtection: true,
        publiclyAccessible: false,
        autoMinorVersionUpgrade: true,
        cloudwatchLogsExports: ['postgresql'],
        cloudwatchLogsRetention: logs.RetentionDays.ONE_MONTH,
      }
    );

    // Retain a final database snapshot when the stack is removed.
    database.applyRemovalPolicy(cdk.RemovalPolicy.SNAPSHOT);

    const databaseSecret = database.secret;

    if (!databaseSecret) {
      throw new Error(
        'The database credentials secret was not generated.'
      );
    }

    // --------------------------------------------------
    // ELASTICACHE: REDIS PRIMARY AND REPLICA
    // --------------------------------------------------

    const redisSubnetGroup = new elasticache.CfnSubnetGroup(
      this,
      'RedisSubnetGroup',
      {
        description: 'Private subnets for Capstone 6 Redis',
        subnetIds: vpc.privateSubnets.map(
          (subnet) => subnet.subnetId
        ),
        cacheSubnetGroupName: 'capstone6-redis-subnets',
      }
    );

    const redisReplicationGroup =
      new elasticache.CfnReplicationGroup(
        this,
        'Capstone6RedisReplicationGroup',
        {
          replicationGroupId: 'capstone6-redis',
          replicationGroupDescription:
            'Highly available Redis cache for Capstone 6',
          engine: 'redis',
          engineVersion: '7.1',
          cacheNodeType: 'cache.t4g.micro',
          numCacheClusters: 2,
          automaticFailoverEnabled: true,
          multiAzEnabled: true,
          cacheSubnetGroupName:
            redisSubnetGroup.ref,
          securityGroupIds: [
            redisSecurityGroup.securityGroupId,
          ],
          atRestEncryptionEnabled: true,
          transitEncryptionEnabled: true,
          port: 6379,
          snapshotRetentionLimit: 1,
        }
      );

    redisReplicationGroup.addDependency(redisSubnetGroup);

    // --------------------------------------------------
    // WEB TASK DEFINITION
    // --------------------------------------------------

    const webTaskDefinition = new ecs.FargateTaskDefinition(
      this,
      'WebTaskDefinition',
      {
        cpu: 256,
        memoryLimitMiB: 512,
      }
    );

    const webContainer = webTaskDefinition.addContainer(
      'WebContainer',
      {
        containerName: 'capstone6-web',
        image: ecs.ContainerImage.fromEcrRepository(
          webRepository,
          'v0.1.0'
        ),
        logging: ecs.LogDrivers.awsLogs({
          logGroup: webLogGroup,
          streamPrefix: 'web',
        }),
        environment: {
          AWS_REGION: cdk.Stack.of(this).region,
          PORT: '3000',
          QUEUE_URL: orderQueue.queueUrl,
          DB_HOST: database.dbInstanceEndpointAddress,
          DB_PORT: database.dbInstanceEndpointPort,
          DB_NAME: 'capstone6',
          REDIS_URL: cdk.Fn.join('', [
            'rediss://',
            redisReplicationGroup.attrPrimaryEndPointAddress,
            ':',
            redisReplicationGroup.attrPrimaryEndPointPort,
          ]),
        },
        portMappings: [
          {
            containerPort: 3000,
            protocol: ecs.Protocol.TCP,
          },
        ],
        healthCheck: {
          command: [
            'CMD-SHELL',
            'node -e "require(\'http\').get(\'http://127.0.0.1:3000/health\',r=>process.exit(r.statusCode===200?0:1)).on(\'error\',()=>process.exit(1))"',
          ],
          interval: cdk.Duration.seconds(30),
          timeout: cdk.Duration.seconds(5),
          retries: 3,
          startPeriod: cdk.Duration.seconds(30),
        },
      }
    );

    webContainer.addSecret(
      'DB_USERNAME',
      ecs.Secret.fromSecretsManager(databaseSecret, 'username')
    );

    webContainer.addSecret(
      'DB_PASSWORD',
      ecs.Secret.fromSecretsManager(databaseSecret, 'password')
    );

    // Web tasks can submit orders to SQS.
    orderQueue.grantSendMessages(webTaskDefinition.taskRole);

    // --------------------------------------------------
    // WORKER TASK DEFINITION
    // --------------------------------------------------

    const workerTaskDefinition = new ecs.FargateTaskDefinition(
      this,
      'WorkerTaskDefinition',
      {
        cpu: 256,
        memoryLimitMiB: 512,
      }
    );

    const workerContainer = workerTaskDefinition.addContainer(
      'WorkerContainer',
      {
        containerName: 'capstone6-worker',
        image: ecs.ContainerImage.fromEcrRepository(
          workerRepository,
          'v0.1.0'
        ),
        logging: ecs.LogDrivers.awsLogs({
          logGroup: workerLogGroup,
          streamPrefix: 'worker',
        }),
        environment: {
          AWS_REGION: cdk.Stack.of(this).region,
          QUEUE_URL: orderQueue.queueUrl,
          DB_HOST: database.dbInstanceEndpointAddress,
          DB_PORT: database.dbInstanceEndpointPort,
          DB_NAME: 'capstone6',
        },
      }
    );

    workerContainer.addSecret(
      'DB_USERNAME',
      ecs.Secret.fromSecretsManager(databaseSecret, 'username')
    );

    workerContainer.addSecret(
      'DB_PASSWORD',
      ecs.Secret.fromSecretsManager(databaseSecret, 'password')
    );

    // Worker tasks can receive, process and delete SQS messages.
    orderQueue.grantConsumeMessages(workerTaskDefinition.taskRole);

    // --------------------------------------------------
    // APPLICATION LOAD BALANCER
    // --------------------------------------------------

    const loadBalancer = new elbv2.ApplicationLoadBalancer(
      this,
      'Capstone6ApplicationLoadBalancer',
      {
        vpc,
        internetFacing: true,
        securityGroup: loadBalancerSecurityGroup,
        vpcSubnets: {
          subnetType: ec2.SubnetType.PUBLIC,
        },
      }
    );

    const listener = loadBalancer.addListener('HttpListener', {
      port: 80,
      open: false,
    });

    // --------------------------------------------------
    // WEB FARGATE SERVICE
    // --------------------------------------------------

    const webService = new ecs.FargateService(
      this,
      'WebFargateService',
      {
        cluster,
        serviceName: 'capstone6-web-service',
        taskDefinition: webTaskDefinition,
        desiredCount: 0,
        assignPublicIp: false,
        securityGroups: [webTaskSecurityGroup],
        vpcSubnets: {
          subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS,
        },
        minHealthyPercent: 50,
        maxHealthyPercent: 200,
        circuitBreaker: {
          rollback: true,
        },
      }
    );

    const webTargetGroup = listener.addTargets('WebTargets', {
      port: 3000,
      protocol: elbv2.ApplicationProtocol.HTTP,
      targets: [
        webService.loadBalancerTarget({
          containerName: 'capstone6-web',
          containerPort: 3000,
        }),
      ],
      healthCheck: {
        path: '/health',
        healthyHttpCodes: '200',
        interval: cdk.Duration.seconds(30),
        timeout: cdk.Duration.seconds(5),
        healthyThresholdCount: 2,
        unhealthyThresholdCount: 3,
      },
    });

    // --------------------------------------------------
    // WORKER FARGATE SERVICE
    // --------------------------------------------------

    const workerService = new ecs.FargateService(
      this,
      'WorkerFargateService',
      {
        cluster,
        serviceName: 'capstone6-worker-service',
        taskDefinition: workerTaskDefinition,
        desiredCount: 0,
        assignPublicIp: false,
        securityGroups: [workerTaskSecurityGroup],
        vpcSubnets: {
          subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS,
        },
        circuitBreaker: {
          rollback: true,
        },
      }
    );

    // --------------------------------------------------
    // --------------------------------------------------
    // --------------------------------------------------
    // CI/CD PIPELINE
    // --------------------------------------------------

    new Capstone6Pipeline(this, 'Capstone6Pipeline', {
      connectionArn: githubConnectionArn.valueAsString,
      webRepository,
      workerRepository,
      cluster,
      webService,
      workerService,
    });

    // ECS SERVICE AUTOSCALING
    // --------------------------------------------------

    const webScaling = webService.autoScaleTaskCount({
      minCapacity: 1,
      maxCapacity: 6,
    });

    webScaling.scaleOnCpuUtilization('WebCpuScaling', {
      targetUtilizationPercent: 60,
      scaleInCooldown: cdk.Duration.seconds(60),
      scaleOutCooldown: cdk.Duration.seconds(60),
    });

    webScaling.scaleOnRequestCount('WebRequestScaling', {
      targetGroup: webTargetGroup,
      requestsPerTarget: 1000,
      scaleInCooldown: cdk.Duration.seconds(60),
      scaleOutCooldown: cdk.Duration.seconds(60),
    });

    const workerScaling = workerService.autoScaleTaskCount({
      minCapacity: 1,
      maxCapacity: 10,
    });

    workerScaling.scaleToTrackCustomMetric('WorkerQueueScaling', {
      metric: orderQueue.metricApproximateNumberOfMessagesVisible({
        period: cdk.Duration.minutes(1),
      }),
      targetValue: 5,
      scaleInCooldown: cdk.Duration.seconds(120),
      scaleOutCooldown: cdk.Duration.seconds(30),
    });

    // --------------------------------------------------
    // AWS BACKUP PLAN
    // --------------------------------------------------

    const backupVault = new backup.BackupVault(this, 'Capstone6BackupVault', {
      backupVaultName: 'capstone6-daily-backup-vault',
    });

    const backupPlan = new backup.BackupPlan(this, 'Capstone6DailyBackupPlan', {
      backupPlanName: 'capstone6-daily-backup-plan',
      backupVault,
      backupPlanRules: [
        new backup.BackupPlanRule({
          backupVault,
          ruleName: 'DailyRdsBackups',
          scheduleExpression: events.Schedule.cron({
            minute: '0',
            hour: '5',
          }),
          deleteAfter: cdk.Duration.days(7),
        }),
      ],
    });

    backupPlan.addSelection('DailyRdsBackupSelection', {
      resources: [
        backup.BackupResource.fromRdsDatabaseInstance(database),
      ],
    });

    // --------------------------------------------------
    // SECONDARY STATIC ERROR WEBSITE
    // --------------------------------------------------

    const errorPageBucket = new s3.Bucket(this, 'Capstone6FailoverErrorPage', {
      websiteIndexDocument: 'index.html',
      websiteErrorDocument: 'index.html',
      publicReadAccess: true,
      blockPublicAccess: new s3.BlockPublicAccess({
        blockPublicAcls: true,
        ignorePublicAcls: true,
        blockPublicPolicy: false,
        restrictPublicBuckets: false,
      }),
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    new s3deploy.BucketDeployment(this, 'Capstone6DeployErrorPage', {
      sources: [s3deploy.Source.asset('static-error')],
      destinationBucket: errorPageBucket,
    });

    // CLOUDFORMATION OUTPUTS
    // --------------------------------------------------

    new cdk.CfnOutput(this, 'Capstone6VpcId', {
      value: vpc.vpcId,
    });

    new cdk.CfnOutput(this, 'OrderQueueUrl', {
      value: orderQueue.queueUrl,
    });

    new cdk.CfnOutput(this, 'OrderDeadLetterQueueUrl', {
      value: orderDeadLetterQueue.queueUrl,
    });

    new cdk.CfnOutput(this, 'WebRepositoryUri', {
      value: webRepository.repositoryUri,
    });

    new cdk.CfnOutput(this, 'WorkerRepositoryUri', {
      value: workerRepository.repositoryUri,
    });

    new cdk.CfnOutput(this, 'EcsClusterName', {
      value: cluster.clusterName,
    });

    new cdk.CfnOutput(this, 'WebServiceName', {
      value: webService.serviceName,
    });

    new cdk.CfnOutput(this, 'WorkerServiceName', {
      value: workerService.serviceName,
    });

    new cdk.CfnOutput(this, 'LoadBalancerDnsName', {
      value: loadBalancer.loadBalancerDnsName,
      description: 'Public DNS name for the Capstone 6 web application',
    });

    new cdk.CfnOutput(this, 'DatabaseEndpoint', {
      value: database.dbInstanceEndpointAddress,
    });

    new cdk.CfnOutput(this, 'DatabaseSecretArn', {
      value: databaseSecret.secretArn,
    });

    new cdk.CfnOutput(this, 'RedisPrimaryEndpoint', {
      value: redisReplicationGroup.attrPrimaryEndPointAddress,
    });

    new cdk.CfnOutput(this, 'RedisPort', {
      value: redisReplicationGroup.attrPrimaryEndPointPort,
    });
  }
}
