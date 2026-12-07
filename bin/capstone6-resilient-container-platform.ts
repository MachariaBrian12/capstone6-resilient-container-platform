#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib/core';
import { Capstone6ResilientContainerPlatformStack } from '../lib/capstone6-resilient-container-platform-stack';

const app = new cdk.App();

new Capstone6ResilientContainerPlatformStack(
  app,
  'Capstone6ResilientContainerPlatformStack',
  {
    env: {
      account: '325657596892',
      region: 'us-east-1',
    },
  }
);
