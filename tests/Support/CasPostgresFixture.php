<?php

declare(strict_types=1);

namespace Tests\Support;

use Illuminate\Support\Facades\DB;
use RuntimeException;
use stdClass;

final class CasPostgresFixture
{
    private const DATABASE = 'sewaellf_educore_test';

    private const ROLE = 'sewaellf_educore_Admin';

    public static function assertSafe(): stdClass
    {
        $runner = getenv('GITHUB_ACTIONS');
        $runnerEnvironment = getenv('RUNNER_ENVIRONMENT');
        $systemId = getenv('EDUCORE_CAS_CI_SYSTEM_ID');
        $address = getenv('EDUCORE_CAS_CI_ADDRESS');
        $port = getenv('EDUCORE_CAS_CI_PORT');
        $ci = $runner !== false || $runnerEnvironment === 'github-hosted'
            || $systemId !== false || $address !== false || $port !== false;

        if (! app()->environment('testing') || config('database.default') !== 'pgsql') {
            throw new RuntimeException('CAS tests require a PostgreSQL testing environment.');
        }

        $connection = DB::connection();
        $config = $connection->getConfig();
        $host = $config['host'] ?? null;
        if (($config['driver'] ?? null) !== 'pgsql' || ($config['database'] ?? null) !== self::DATABASE
            || ($config['username'] ?? null) !== self::ROLE || ! is_string($host)
            || ($config['url'] ?? '') !== '' || isset($config['read']) || isset($config['write'])) {
            throw new RuntimeException('Unexpected CAS PostgreSQL connection configuration.');
        }

        if ($ci) {
            if ($runner !== 'true' || $runnerEnvironment !== 'github-hosted'
                || $systemId === false || preg_match('/^[1-9][0-9]{17,19}$/D', $systemId) !== 1
                || $address === false || filter_var($address, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4) === false
                || $port === false || preg_match('/^[1-9][0-9]{0,4}$/D', $port) !== 1 || (int) $port > 65535
                || $host !== '127.0.0.1' || (string) ($config['port'] ?? '') !== $port) {
                throw new RuntimeException('Missing or invalid CAS GitHub PostgreSQL fixture identity.');
            }
        } elseif (! str_starts_with($host, '/')) {
            throw new RuntimeException('The local CAS fixture requires a Unix socket path.');
        }

        // Read the actual writer connection. CI obtains the expected system ID
        // from inside the service container, independently of this TCP endpoint.
        $identity = $connection->selectOne(
            "select current_database() as database_name, current_user as database_user,
                session_user as login_role, pg_backend_pid() as pid,
                current_setting('cluster_name') as cluster,
                current_setting('server_version_num')::int / 10000 as major,
                host(inet_server_addr()) as address, inet_server_port() as port,
                current_setting('transaction_isolation') as isolation",
            [],
            false,
        );

        if ($identity->database_name !== self::DATABASE || $identity->database_user !== self::ROLE
            || $identity->login_role !== self::ROLE || (int) $identity->major !== 16
            || $identity->isolation !== 'read committed') {
            throw new RuntimeException('CAS PostgreSQL database, role, version or isolation did not match.');
        }

        if ($ci) {
            if ($identity->address !== $address || (string) $identity->port !== $port
                || $connection->scalar('select system_identifier::text from pg_catalog.pg_control_system()', [], false) !== $systemId) {
                throw new RuntimeException('CAS PostgreSQL connection is not the verified CI service.');
            }
        } elseif ($identity->cluster !== 'PX-STUDIO-S2-CAS-TEST' || $identity->address !== null || $identity->port !== null) {
            throw new RuntimeException('CAS PostgreSQL connection is not the private local fixture.');
        }

        return $identity;
    }
}
