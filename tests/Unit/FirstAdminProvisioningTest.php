<?php

namespace Tests\Unit;

use App\Application\Identity\FirstAdminAuthorization;
use App\Application\Identity\FirstAdminTransaction;
use App\Application\Identity\ProvisionFirstAdmin;
use App\Application\Support\TransactionManager;
use Illuminate\Database\Connection;
use LogicException;
use Mockery;
use RuntimeException;
use Tests\TestCase;

class FirstAdminProvisioningTest extends TestCase
{
    public function test_missing_or_invalid_grant_refuses_even_in_uat(): void
    {
        $this->app['env'] = 'uat';
        config(['app.env' => 'uat', 'app.debug' => false]);
        foreach ([null, [], ['version' => 1, 'environment' => 'uat', 'uid' => 0]] as $grant) {
            $policy = Mockery::mock(FirstAdminAuthorization::class)->makePartial()->shouldAllowMockingProtectedMethods();
            $read = $policy->shouldReceive('readGrant')->once();
            if ($grant === null) {
                $read->andThrow(new RuntimeException('First Admin installation policy is missing or unsafe.'));
            } else {
                $read->andReturn($grant);
            }
            try {
                $policy->authorize();
                $this->fail('Unapproved installation was accepted.');
            } catch (RuntimeException $exception) {
                $this->assertStringContainsString('installation', $exception->getMessage());
            }
        }
    }

    public function test_policy_can_pin_a_non_default_port_and_role_but_rejects_live_mismatches(): void
    {
        $grant = ['database' => 'preview_test', 'role' => 'preview_app', 'port' => 15432, 'address' => '127.0.0.1'];
        $expected = (object) [
            'database_name' => 'preview_test', 'role_name' => 'preview_app', 'login_name' => 'preview_app',
            'server_port' => 15432, 'server_address' => '127.0.0.1', 'server_major' => 16,
            'timezone' => 'UTC', 'allowed' => 1,
        ];
        $policy = new FirstAdminAuthorization;
        $connection = Mockery::mock(Connection::class);
        $connection->shouldReceive('selectOne')->with(Mockery::type('string'), [], false)->once()->andReturn($expected);
        $policy->assertLiveIdentity($connection, $grant);
        foreach ([
            'database_name' => 'wrong', 'role_name' => 'wrong', 'login_name' => 'wrong',
            'server_port' => 5432, 'server_address' => '127.0.0.2', 'allowed' => 0,
        ] as $field => $value) {
            $connection->shouldReceive('selectOne')->with(Mockery::type('string'), [], false)->once()
                ->andReturn((object) array_replace((array) $expected, [$field => $value]));
            try {
                $policy->assertLiveIdentity($connection, $grant);
                $this->fail('Unexpected database identity accepted: '.$field);
            } catch (RuntimeException $exception) {
                $this->assertSame('First Admin database identity or privileges are unsafe.', $exception->getMessage());
            }
        }
    }

    public function test_weak_password_never_starts_a_transaction(): void
    {
        $policy = Mockery::mock(FirstAdminAuthorization::class);
        $policy->shouldReceive('authorize')->once()->andReturn([]);
        $policy->shouldReceive('connection')->with([])->once()->andReturn(Mockery::mock(Connection::class));
        $transactions = Mockery::mock(TransactionManager::class);
        $transactions->shouldReceive('run')->never();

        $this->expectExceptionMessage('Invalid first Admin credentials.');
        (new ProvisionFirstAdmin($policy, new FirstAdminTransaction, $transactions))
            ->execute('Trial Admin', 'trial@example.test', 'weak');
    }

    public function test_transaction_core_requires_an_active_postgresql_transaction(): void
    {
        $connection = Mockery::mock(Connection::class);
        $connection->shouldReceive('getDriverName')->once()->andReturn('pgsql');
        $connection->shouldReceive('transactionLevel')->once()->andReturn(0);
        $connection->shouldReceive('select')->never();
        $this->expectException(LogicException::class);

        (new FirstAdminTransaction)->create($connection, 'Trial Admin', 'trial@example.test', 'fixture');
    }

    public function test_cli_reports_success_with_a_mock_service_and_no_credentials_in_output(): void
    {
        $service = Mockery::mock(ProvisionFirstAdmin::class);
        $service->shouldReceive('assertReady')->once()->ordered();
        $service->shouldReceive('execute')->once()->ordered()->with('Trial Admin', 'trial@example.test', 'synthetic-input');
        $this->app->instance(ProvisionFirstAdmin::class, $service);

        $this->artisan('educore:provision-first-admin', ['name' => 'Trial Admin', 'email' => 'trial@example.test'])
            ->expectsQuestion('First Admin password', 'synthetic-input')
            ->expectsQuestion('Confirm First Admin password', 'synthetic-input')
            ->expectsOutputToContain('First Admin provisioned.')
            ->doesntExpectOutputToContain('synthetic-input')
            ->assertSuccessful();
    }

    public function test_cli_hides_secrets_in_failure_output(): void
    {
        $service = Mockery::mock(ProvisionFirstAdmin::class);
        $service->shouldReceive('assertReady')->once()->ordered();
        $service->shouldReceive('execute')->once()->ordered()
            ->with('Trial Admin', 'trial@example.test', 'synthetic-input')
            ->andThrow(new RuntimeException('private diagnostic synthetic-input'));
        $this->app->instance(ProvisionFirstAdmin::class, $service);

        $this->artisan('educore:provision-first-admin', ['name' => 'Trial Admin', 'email' => 'trial@example.test'])
            ->expectsQuestion('First Admin password', 'synthetic-input')
            ->expectsQuestion('Confirm First Admin password', 'synthetic-input')
            ->doesntExpectOutputToContain('synthetic-input')
            ->assertFailed();
    }

    public function test_cli_rejects_mismatched_confirmation(): void
    {
        $service = Mockery::mock(ProvisionFirstAdmin::class);
        $service->shouldReceive('assertReady')->once();
        $service->shouldReceive('execute')->never();
        $this->app->instance(ProvisionFirstAdmin::class, $service);

        $this->artisan('educore:provision-first-admin', ['name' => 'Trial Admin', 'email' => 'trial@example.test'])
            ->expectsQuestion('First Admin password', 'synthetic-input-a')
            ->expectsQuestion('Confirm First Admin password', 'synthetic-input-b')
            ->assertFailed();
    }

    public function test_noninteractive_cli_refuses_before_preflight(): void
    {
        $service = Mockery::mock(ProvisionFirstAdmin::class);
        $service->shouldReceive('assertReady')->never();
        $service->shouldReceive('execute')->never();
        $this->app->instance(ProvisionFirstAdmin::class, $service);

        $this->artisan('educore:provision-first-admin', [
            'name' => 'Trial Admin', 'email' => 'trial@example.test', '--no-interaction' => true,
        ])->assertFailed();
    }
}
