import { Construct } from 'constructs';
import * as codebuild from 'aws-cdk-lib/aws-codebuild';
import * as codepipeline from 'aws-cdk-lib/aws-codepipeline';
import * as cpactions from 'aws-cdk-lib/aws-codepipeline-actions';
import * as ecr from 'aws-cdk-lib/aws-ecr';
import * as ecs from 'aws-cdk-lib/aws-ecs';

interface Capstone6PipelineProps {
  connectionArn: string;
  webRepository: ecr.IRepository;
  workerRepository: ecr.IRepository;
  cluster: ecs.ICluster;
  webService: ecs.IBaseService;
  workerService: ecs.IBaseService;
}

export class Capstone6Pipeline extends Construct {
  constructor(
    scope: Construct,
    id: string,
    props: Capstone6PipelineProps,
  ) {
    super(scope, id);

    const sourceOutput = new codepipeline.Artifact('SourceArtifact');
    const buildOutput = new codepipeline.Artifact('BuildArtifact');

    const buildProject = new codebuild.PipelineProject(
      this,
      'BuildAndPushProject',
      {
        environment: {
          buildImage: codebuild.LinuxBuildImage.STANDARD_7_0,
          privileged: true,
        },
        environmentVariables: {
          WEB_REPOSITORY_URI: {
            value: props.webRepository.repositoryUri,
          },
          WORKER_REPOSITORY_URI: {
            value: props.workerRepository.repositoryUri,
          },
        },
        buildSpec: codebuild.BuildSpec.fromObject({
          version: '0.2',
          phases: {
            pre_build: {
              commands: [
                'set -eu',
                'IMAGE_TAG=$(echo "$CODEBUILD_RESOLVED_SOURCE_VERSION" | cut -c 1-7)-$CODEBUILD_BUILD_NUMBER',
                'REGISTRY=$(echo "$WEB_REPOSITORY_URI" | cut -d/ -f1)',
                'aws ecr get-login-password --region "$AWS_DEFAULT_REGION" | docker login --username AWS --password-stdin "$REGISTRY"',
              ],
            },
            build: {
              commands: [
                'docker build -t "$WEB_REPOSITORY_URI:$IMAGE_TAG" app/web',
                'docker build -t "$WORKER_REPOSITORY_URI:$IMAGE_TAG" app/worker',
              ],
            },
            post_build: {
              commands: [
                'docker push "$WEB_REPOSITORY_URI:$IMAGE_TAG"',
                'docker push "$WORKER_REPOSITORY_URI:$IMAGE_TAG"',
                'printf \'[{"name":"capstone6-web","imageUri":"%s"}]\\n\' "$WEB_REPOSITORY_URI:$IMAGE_TAG" > web-imagedefinitions.json',
                'printf \'[{"name":"capstone6-worker","imageUri":"%s"}]\\n\' "$WORKER_REPOSITORY_URI:$IMAGE_TAG" > worker-imagedefinitions.json',
              ],
            },
          },
          artifacts: {
            files: [
              'web-imagedefinitions.json',
              'worker-imagedefinitions.json',
            ],
          },
        }),
      },
    );

    props.webRepository.grantPullPush(buildProject);
    props.workerRepository.grantPullPush(buildProject);

    const pipeline = new codepipeline.Pipeline(this, 'Pipeline', {
      pipelineName: 'capstone6-resilient-platform-pipeline',
      pipelineType: codepipeline.PipelineType.V2,
      restartExecutionOnUpdate: false,
    });

    pipeline.addStage({
      stageName: 'Source',
      actions: [
        new cpactions.CodeStarConnectionsSourceAction({
          actionName: 'GitHub_Source',
          owner: 'MachariaBrian12',
          repo: 'capstone6-resilient-container-platform',
          branch: 'main',
          connectionArn: props.connectionArn,
          output: sourceOutput,
          triggerOnPush: true,
        }),
      ],
    });

    pipeline.addStage({
      stageName: 'Build',
      actions: [
        new cpactions.CodeBuildAction({
          actionName: 'Build_And_Push_Images',
          project: buildProject,
          input: sourceOutput,
          outputs: [buildOutput],
        }),
      ],
    });

    pipeline.addStage({
      stageName: 'Deploy',
      actions: [
        new cpactions.EcsDeployAction({
          actionName: 'Deploy_Web_Service',
          service: props.webService,
          imageFile: buildOutput.atPath('web-imagedefinitions.json'),
        }),
        new cpactions.EcsDeployAction({
          actionName: 'Deploy_Worker_Service',
          service: props.workerService,
          imageFile: buildOutput.atPath('worker-imagedefinitions.json'),
        }),
      ],
    });
  }
}
