// Pins the decided prod settings (Rasel, Oct 23; docs/work/R1-cicd.md, "Prod go-live checklist"):
// the same account as dev, plain Fargate with auto scaling from 2 to 6 tasks on CPU, a maximum
// that stays inside the database's connections, RDS t3.small with 35 days of backups, single-AZ,
// and a CI stack that reuses dev's account-wide GitHub OIDC provider and image cache. Nothing
// here talks to AWS: the stacks are synthesized in memory, as `cdk synth` does.
import { App, type Stack, Validations } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { AwsSolutionsChecks } from 'cdk-nag';
import { describe, expect, it } from 'vitest';
import { cdkJsonContext } from '../src/cdk-context';
import {
  API_DB_POOL_SIZE,
  apiConnectionPeak,
  configFor,
  DB_CONNECTION_HEADROOM,
  DB_MAX_CONNECTIONS,
  type EnvConfig,
  FIRMIVRA_COM,
} from '../src/config';
import { addNagSuppressions } from '../src/nag';
import { createStacks } from '../src/stacks';

function build(overrides: Partial<EnvConfig> = {}) {
  const app = new App({ context: { ...cdkJsonContext(), env: 'prod' } });
  const config = configFor('prod', overrides);
  const stacks = createStacks(app, config);
  addNagSuppressions(stacks, config);
  Validations.of(app).addPlugins(new AwsSolutionsChecks(app));
  return { app, stacks, config };
}

const { app, stacks, config } = build();
const t = (stack: Stack | undefined) => {
  if (!stack) throw new Error('stack not created');
  return Template.fromStack(stack);
};

describe('prod API environment', () => {
  it('sends texts through SNS (only dev logs them)', () => {
    const defs = JSON.stringify(t(stacks.app).findResources('AWS::ECS::TaskDefinition'));
    expect(defs).toContain('{"Name":"SMS_MODE","Value":"sns"}');
  });

  it("sends a firm's campaigns to its clients (only dev holds them)", () => {
    const defs = JSON.stringify(t(stacks.app).findResources('AWS::ECS::TaskDefinition'));
    expect(defs).toContain('{"Name":"COMMUNICATIONS_MAIL","Value":"live"}');
  });
});

describe('prod config', () => {
  it("uses firmivra.com's Route 53 zone (made and delegated on Oct 24)", () => {
    expect(config.customDomain).toBe(FIRMIVRA_COM);
    expect(config.customDomain?.hostedZoneId).toBe('Z06906951XI9J0KSHI8TO');
    // No public website on prod until Octavia approves it.
    expect(config.customDomain?.websiteHost).toBeUndefined();
    expect(config.customDomain?.hosts).toEqual({
      admin: 'admin.firmivra.com',
      app: 'app.firmivra.com',
      portal: 'portal.firmivra.com',
    });
    expect(config.cognitoEmail?.from).toBe('no-reply@firmivra.com');
    expect(config.sesSandboxSendFromAnyIdentity).toBe(false);
    expect(config.stripeSecretName).toBe('firmivra/prod/stripe');
  });

  it("keeps the API's connections inside the database's, rollouts included", () => {
    // 6 tasks, each with pg's pool of 10, twice over during a rolling deploy.
    expect(apiConnectionPeak(config)).toBe(6 * 2 * API_DB_POOL_SIZE);
    expect(apiConnectionPeak(config) + DB_CONNECTION_HEADROOM).toBeLessThanOrEqual(
      DB_MAX_CONNECTIONS['t3.small']!,
    );
    const tooMany = { ...config.task, autoScaling: { min: 2, max: 8, cpuPercent: 55 } };
    expect(() => configFor('prod', { task: tooMany })).toThrow(/exceed db\.t3\.small/);
    // Dev's single task fits its t3.micro too.
    expect(apiConnectionPeak(configFor('dev')) + DB_CONNECTION_HEADROOM).toBeLessThanOrEqual(
      DB_MAX_CONNECTIONS['t3.micro']!,
    );
  });
});

describe('prod stacks', () => {
  it('synthesize with no unacknowledged cdk-nag findings', () => {
    expect(() => app.synth()).not.toThrow();
    expect(Object.keys(stacks).filter((k) => stacks[k as keyof typeof stacks])).toEqual([
      'network',
      'data',
      'auth',
      'email',
      'app',
      'ci',
    ]);
  });

  it('run PostgreSQL on db.t3.small, single-AZ, with 35 days of backups and 20 to 100 GiB', () => {
    t(stacks.data).hasResourceProperties('AWS::RDS::DBInstance', {
      DBInstanceClass: 'db.t3.small',
      MultiAZ: false,
      BackupRetentionPeriod: 35,
      AllocatedStorage: '20',
      MaxAllocatedStorage: 100,
      DeletionProtection: true,
    });
  });

  it('run api and web on plain Fargate (no Spot) at 0.5 vCPU and 1 GB', () => {
    const app = t(stacks.app);
    app.allResourcesProperties('AWS::ECS::Service', {
      CapacityProviderStrategy: [{ CapacityProvider: 'FARGATE', Weight: 1 }],
    });
    for (const family of ['firmivra-prod-api', 'firmivra-prod-web']) {
      app.hasResourceProperties('AWS::ECS::TaskDefinition', {
        Family: family,
        Cpu: '512',
        Memory: '1024',
      });
    }
  });

  it('keeps healthy tasks serving until replacements pass container and ALB checks', () => {
    const app = t(stacks.app);
    app.allResourcesProperties('AWS::ECS::Service', {
      DeploymentConfiguration: Match.objectLike({
        MinimumHealthyPercent: 100,
        MaximumPercent: 200,
        DeploymentCircuitBreaker: { Enable: true, Rollback: true },
      }),
      HealthCheckGracePeriodSeconds: 60,
    });

    for (const [name, port, path] of [
      ['api', 4000, '/api/v1/health'],
      ['web', 3000, '/healthz'],
    ] as const) {
      app.hasResourceProperties('AWS::ECS::TaskDefinition', {
        Family: `firmivra-prod-${name}`,
        ContainerDefinitions: Match.arrayWith([
          Match.objectLike({
            Name: name,
            Essential: true,
            HealthCheck: {
              Command: ['CMD', 'wget', '-qO-', `http://127.0.0.1:${port}${path}`],
              Interval: 30,
              Timeout: 5,
              StartPeriod: 20,
              Retries: 3,
            },
          }),
        ]),
      });
      app.hasResourceProperties('AWS::ElasticLoadBalancingV2::TargetGroup', {
        Name: `firmivra-prod-${name}`,
        Port: port,
        HealthCheckPath: path,
        Matcher: { HttpCode: '200' },
      });
    }
  });

  it('leave the task count to auto scaling: 2 to 6 per service on 55% CPU, 0 without an image', () => {
    const app = t(stacks.app);
    // No count in the template once there is an image: a deploy keeps a scaled-out service.
    app.allResourcesProperties('AWS::ECS::Service', {
      DesiredCount: { 'Fn::If': ['HasImage', { Ref: 'AWS::NoValue' }, 0] },
    });
    app.resourceCountIs('AWS::ApplicationAutoScaling::ScalableTarget', 2);
    app.allResourcesProperties('AWS::ApplicationAutoScaling::ScalableTarget', {
      MinCapacity: { 'Fn::If': ['HasImage', 2, 0] },
      MaxCapacity: { 'Fn::If': ['HasImage', 6, 0] },
      ScalableDimension: 'ecs:service:DesiredCount',
      ServiceNamespace: 'ecs',
      RoleARN: Match.stringLikeRegexp(
        'aws-service-role/ecs.application-autoscaling.amazonaws.com/AWSServiceRoleForApplicationAutoScaling_ECSService',
      ),
    });
    app.resourceCountIs('AWS::ApplicationAutoScaling::ScalingPolicy', 2);
    app.allResourcesProperties('AWS::ApplicationAutoScaling::ScalingPolicy', {
      PolicyType: 'TargetTrackingScaling',
      TargetTrackingScalingPolicyConfiguration: {
        PredefinedMetricSpecification: { PredefinedMetricType: 'ECSServiceAverageCPUUtilization' },
        TargetValue: 55,
        ScaleOutCooldown: 60,
        ScaleInCooldown: 300,
      },
    });
  });

  it("reuse dev's GitHub OIDC provider and image cache, and add no pull request role", () => {
    const ci = t(stacks.ci);
    expect(Object.keys(ci.findResources('Custom::AWSCDKOpenIdConnectProvider'))).toEqual([]);
    ci.resourceCountIs('AWS::IAM::OIDCProvider', 0);
    ci.resourceCountIs('AWS::ECR::PullThroughCacheRule', 0);
    expect(stacks.ci.pullRequestRole).toBeUndefined();
    ci.resourceCountIs('AWS::IAM::Role', 1);
    ci.hasResourceProperties('AWS::IAM::Role', {
      RoleName: 'firmivra-prod-github-deploy',
      AssumeRolePolicyDocument: {
        Statement: [
          Match.objectLike({
            Principal: {
              Federated:
                'arn:aws:iam::778127141557:oidc-provider/token.actions.githubusercontent.com',
            },
            // Only the prod GitHub environment (v* tags, required reviewers), never dev's.
            Condition: {
              StringEquals: {
                'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com',
                'token.actions.githubusercontent.com:sub':
                  'repo:RaselMridha792@149437621/firmivra@1404534844:environment:prod',
              },
            },
          }),
        ],
      },
    });
  });

  it('let the deploy role describe, start and stop only the prod database (the hold)', () => {
    const statements = Object.values(t(stacks.ci).findResources('AWS::IAM::Policy')).flatMap(
      (p) =>
        (p['Properties'] as { PolicyDocument: { Statement: Record<string, unknown>[] } })
          .PolicyDocument.Statement,
    );
    const rds = statements.filter((s) => JSON.stringify(s['Action']).includes('rds:'));
    expect(rds).toHaveLength(1);
    expect(rds[0]!['Action']).toEqual([
      'rds:DescribeDBInstances',
      'rds:StartDBInstance',
      'rds:StopDBInstance',
    ]);
    expect(rds[0]!['Resource']).toBe(
      'arn:aws:rds:us-east-1:778127141557:db:firmivra-prod-postgres',
    );
  });

  it('grant the deploy role by name, so the CI stack comes before the app stack', () => {
    // deploy-prod.yml creates the app stack with this role on the first v* tag.
    app.synth();
    expect(stacks.ci.dependencies).not.toContain(stacks.app);
    const ci = JSON.stringify(t(stacks.ci).toJSON());
    expect(ci).not.toMatch(/Fn::ImportValue|Fn::GetStackOutput/);
    for (const key of ['api', 'web', 'migrate']) {
      expect(ci).toContain(`:ecr:us-east-1:778127141557:repository/firmivra-prod-${key}"`);
    }
    expect(ci).toContain(
      '"ecs:cluster":"arn:aws:ecs:us-east-1:778127141557:cluster/firmivra-prod-cluster"',
    );
    expect(ci).toContain('task-definition/firmivra-prod-migrate:*');
    expect(ci).toContain('"arn:aws:iam::778127141557:role/firmivra-prod-app-MigrateTask*"');
    expect(ci).toContain(':logs:us-east-1:778127141557:log-group:/firmivra/prod/migrate:*');

    // The names are the app stack's own.
    const appStack = t(stacks.app);
    for (const key of ['api', 'web', 'migrate']) {
      appStack.hasResourceProperties('AWS::ECR::Repository', {
        RepositoryName: `firmivra-prod-${key}`,
      });
    }
    appStack.hasResourceProperties('AWS::ECS::Cluster', { ClusterName: 'firmivra-prod-cluster' });
    appStack.hasResourceProperties('AWS::Logs::LogGroup', {
      LogGroupName: '/firmivra/prod/migrate',
    });
    const [migrate] = Object.values(
      appStack.findResources('AWS::ECS::TaskDefinition', {
        Properties: { Family: 'firmivra-prod-migrate' },
      }),
    ) as { Properties: Record<'TaskRoleArn' | 'ExecutionRoleArn', { 'Fn::GetAtt': string[] }> }[];
    // Unnamed roles: CloudFormation names them firmivra-prod-app-<logical id>-<suffix>.
    for (const ref of [migrate!.Properties.TaskRoleArn, migrate!.Properties.ExecutionRoleArn]) {
      expect(ref['Fn::GetAtt'][0]).toMatch(/^MigrateTask/);
    }
  });
});

describe('prod app alarms (launch readiness, Nov 17)', () => {
  const APP_ALARMS = [
    'api-5xx',
    'alb-5xx',
    'audit-write-failed',
    'api-unhealthy-targets',
    'web-unhealthy-targets',
    'api-no-healthy-targets',
    'web-no-healthy-targets',
    'db-free-storage',
    'db-cpu',
  ].map((n) => `firmivra-prod-${n}`);
  const alarms = () =>
    Object.values(t(stacks.app).findResources('AWS::CloudWatch::Alarm'))
      .map((r) => r['Properties'] as Record<string, unknown>)
      .filter((p) => APP_ALARMS.includes(String(p['AlarmName'])));

  it('cover 5xx, audit write failures, target health, and the database, each emailing the alarm topic on ALARM and OK', () => {
    const found = alarms();
    expect(found.map((p) => p['AlarmName']).sort()).toEqual([...APP_ALARMS].sort());
    for (const p of found) {
      for (const key of ['AlarmActions', 'OKActions']) {
        expect(JSON.stringify(p[key])).toMatch(/AlarmTopic/);
      }
      // With no task left the load balancer counts no target at all: that is down, not quiet.
      expect(p['TreatMissingData'], String(p['AlarmName'])).toBe(
        String(p['AlarmName']).endsWith('-no-healthy-targets') ? 'breaching' : 'notBreaching',
      );
    }
  });

  it('name the database by its identifier, so the app stack imports nothing new from the data stack', () => {
    const db = alarms().filter((p) => String(p['AlarmName']).includes('-db-'));
    expect(db).toHaveLength(2);
    for (const p of db) {
      expect(p['Dimensions']).toEqual([
        { Name: 'DBInstanceIdentifier', Value: 'firmivra-prod-postgres' },
      ]);
    }
    expect(JSON.stringify(t(stacks.app).toJSON())).not.toMatch(/Fn::ImportValue[^}]*Postgres/);
  });

  it('wait out a rollout: unhealthy for 3 minutes, no healthy task for 2', () => {
    const by = Object.fromEntries(alarms().map((p) => [String(p['AlarmName']), p]));
    expect(by['firmivra-prod-api-unhealthy-targets']).toMatchObject({
      Period: 60,
      EvaluationPeriods: 3,
      DatapointsToAlarm: 3,
      Threshold: 1,
    });
    expect(by['firmivra-prod-web-no-healthy-targets']).toMatchObject({
      Period: 60,
      EvaluationPeriods: 2,
      ComparisonOperator: 'LessThanThreshold',
      Threshold: 1,
    });
  });
});

describe('prod email', () => {
  it('has the email event feed: delivered, bounced and complaint results', () => {
    t(stacks.app).resourceCountIs('AWS::SES::ConfigurationSetEventDestination', 1);
  });

  it("writes no DMARC record: firmivra.com keeps its own (the company mail's)", () => {
    expect(config.dmarcRecord).toBe(false);
    const email = t(stacks.email);
    const txt = Object.values(email.findResources('AWS::Route53::RecordSet'))
      .map((r) => r['Properties'] as { Name?: string; Type?: string })
      .filter((p) => p.Type === 'TXT' && String(p.Name).startsWith('_dmarc'));
    expect(txt).toEqual([]);
  });
});

describe('dev keeps its settings', () => {
  const dev = createStacks(
    new App({ context: { ...cdkJsonContext(), env: 'dev' } }),
    configFor('dev'),
  );

  it('still owns the account-wide CI pieces', () => {
    const ci = Template.fromStack(dev.ci);
    ci.resourceCountIs('AWS::ECR::PullThroughCacheRule', 1);
    expect(dev.ci.pullRequestRole).toBeDefined();
    ci.resourceCountIs('AWS::IAM::Role', 2);
  });

  it('gives its deploy role nothing on RDS (only prod has a hold)', () => {
    expect(JSON.stringify(Template.fromStack(dev.ci).toJSON())).not.toMatch(/"rds:/);
  });

  it("grants its deploy role on the app stack's resources by reference, as deployed", () => {
    expect(JSON.stringify(Template.fromStack(dev.ci).toJSON())).toMatch(/Fn::GetStackOutput/);
  });

  it('writes its own DMARC record on dev.firmivra.com', () => {
    expect(configFor('dev').dmarcRecord).toBe(true);
    Template.fromStack(dev.email!).hasResourceProperties('AWS::Route53::RecordSet', {
      Name: '_dmarc.dev.firmivra.com.',
      Type: 'TXT',
    });
  });

  it('runs two tasks per service on Spot (one always serves during a deploy), with no auto scaling', () => {
    const app = Template.fromStack(dev.app);
    app.allResourcesProperties('AWS::ECS::Service', {
      DesiredCount: { 'Fn::If': ['HasImage', 2, 0] },
      DeploymentConfiguration: Match.objectLike({
        MinimumHealthyPercent: 100,
        MaximumPercent: 200,
      }),
      HealthCheckGracePeriodSeconds: 60,
      CapacityProviderStrategy: [{ CapacityProvider: 'FARGATE_SPOT', Weight: 1 }],
    });
    app.resourceCountIs('AWS::ApplicationAutoScaling::ScalableTarget', 0);
  });

  it('has no app alarms (Spot, and its topic emails a person): only the malware scan and email event ones', () => {
    const names = Object.values(
      Template.fromStack(dev.app).findResources('AWS::CloudWatch::Alarm'),
    ).map((r) => String((r['Properties'] as { AlarmName?: unknown }).AlarmName));
    expect(names.length).toBeGreaterThan(0);
    for (const n of names) expect(n).toMatch(/^firmivra-dev-(malware-scan|email-events)-/);
  });

  it('keeps the dev API and web checks on the ALB', () => {
    const app = Template.fromStack(dev.app);
    for (const name of ['api', 'web']) {
      app.hasResourceProperties('AWS::ECS::TaskDefinition', {
        Family: `firmivra-dev-${name}`,
        ContainerDefinitions: Match.arrayWith([
          Match.objectLike({ Name: name, HealthCheck: Match.absent() }),
        ]),
      });
    }
  });
});
