<?php

namespace App\Application\Identity;

use Illuminate\Database\Connection;
use Illuminate\Support\Facades\DB;
use RuntimeException;

class FirstAdminAuthorization
{
    private const DIRECTORY = '/etc/educore';

    private const PATH = self::DIRECTORY.'/first-admin.json';

    /** @return array{version:int,environment:string,uid:int,host:string,address:string,port:int,database:string,role:string} */
    public function authorize(): array
    {
        $grant = $this->readGrant();
        if (PHP_SAPI !== 'cli'
            || ! function_exists('posix_geteuid')
            || array_diff(array_keys($grant), ['version', 'environment', 'uid', 'host', 'address', 'port', 'database', 'role']) !== []
            || ($grant['version'] ?? null) !== 1
            || ! in_array($grant['environment'] ?? null, ['uat', 'preview'], true)
            || ! is_int($grant['uid'] ?? null) || $grant['uid'] < 1 || $grant['uid'] !== posix_geteuid()
            || ! is_int($grant['port'] ?? null) || $grant['port'] < 1 || $grant['port'] > 65535
            || ! is_string($grant['address'] ?? null) || filter_var($grant['address'], FILTER_VALIDATE_IP) === false
            || ! is_string($grant['host'] ?? null) || preg_match('/\A[a-zA-Z0-9.-]{1,253}\z/D', $grant['host']) !== 1
            || ! is_string($grant['database'] ?? null) || preg_match('/\A[a-z][a-z0-9_]{0,62}\z/D', $grant['database']) !== 1
            || ! is_string($grant['role'] ?? null) || preg_match('/\A[a-z][a-z0-9_]{0,62}\z/D', $grant['role']) !== 1
            || ! app()->environment($grant['environment'])
            || config('app.env') !== $grant['environment']
            || config('app.debug') !== false
        ) {
            throw new RuntimeException('First Admin installation is not authorized.');
        }

        return $grant;
    }

    public function connection(array $grant): Connection
    {
        $config = config('database.connections.pgsql');
        $urls = [$config['url'] ?? null, $_ENV['DB_URL'] ?? null, $_SERVER['DB_URL'] ?? null, getenv('DB_URL')];
        if (DB::getDefaultConnection() !== 'pgsql'
            || ($config['driver'] ?? null) !== 'pgsql'
            || ($config['host'] ?? null) !== $grant['host']
            || (string) ($config['port'] ?? '') !== (string) $grant['port']
            || ($config['database'] ?? null) !== $grant['database']
            || ($config['username'] ?? null) !== $grant['role']
            || ($config['prefix'] ?? '') !== ''
            || isset($config['read']) || isset($config['write'])
            || array_filter($urls, fn ($url) => $url !== null && $url !== false && $url !== '') !== []
        ) {
            throw new RuntimeException('First Admin connection does not match its installation policy.');
        }

        $connection = DB::connection('pgsql');
        if ($connection->transactionLevel() !== 0) {
            throw new RuntimeException('First Admin provisioning requires an outermost transaction.');
        }

        return $connection;
    }

    public function assertLiveIdentity(Connection $connection, array $grant): void
    {
        $identity = $connection->selectOne(<<<'SQL'
            SELECT current_database() AS database_name, current_user AS role_name,
                   session_user AS login_name, inet_server_port() AS server_port,
                   host(inet_server_addr()) AS server_address,
                   current_setting('server_version_num')::integer / 10000 AS server_major,
                   current_setting('TimeZone') AS timezone,
                   CASE WHEN r.rolcanlogin AND NOT (
                       r.rolsuper OR r.rolcreatedb OR r.rolcreaterole
                       OR r.rolreplication OR r.rolbypassrls
                   ) AND NOT EXISTS (
                       SELECT 1 FROM pg_catalog.pg_auth_members m WHERE m.member = r.oid
                   ) AND NOT has_database_privilege(current_database(), 'CREATE')
                     AND NOT EXISTS (
                         SELECT 1 FROM pg_catalog.pg_namespace n
                         WHERE n.nspname !~ '^pg_temp_' AND has_schema_privilege(n.oid, 'CREATE')
                     )
                     AND current_schemas(false) = ARRAY['public']::name[]
                     AND to_regclass('users') = to_regclass('public.users')
                     AND NOT row_security_active('public.users')
                     AND NOT pg_has_role(t.relowner, 'USAGE')
                     AND has_table_privilege('public.users', 'SELECT')
                     AND has_table_privilege('public.users', 'INSERT')
                     AND has_table_privilege('public.users', 'UPDATE')
                   THEN 1 ELSE 0 END AS allowed
              FROM pg_catalog.pg_roles r
              JOIN pg_catalog.pg_class t ON t.oid = to_regclass('public.users')
             WHERE r.rolname = current_user
            SQL, [], false);

        if ($identity === null
            || $identity->database_name !== $grant['database']
            || $identity->role_name !== $grant['role']
            || $identity->login_name !== $grant['role']
            || (int) $identity->server_port !== $grant['port']
            || ! is_string($identity->server_address)
            || inet_pton($identity->server_address) !== inet_pton($grant['address'])
            || (int) $identity->server_major !== 16
            || $identity->timezone !== 'UTC'
            || (int) $identity->allowed !== 1
        ) {
            throw new RuntimeException('First Admin database identity or privileges are unsafe.');
        }
    }

    /** @return array<string,mixed> */
    protected function readGrant(): array
    {
        foreach (['/', '/etc', self::DIRECTORY] as $directory) {
            $state = @lstat($directory);
            if ($state === false || ($state['mode'] & 0170000) !== 0040000
                || $state['uid'] !== 0 || ($state['mode'] & 0022) !== 0) {
                throw new RuntimeException('First Admin installation policy path is unsafe.');
            }
        }

        $before = @lstat(self::PATH);
        if ($before === false || ($before['mode'] & 0170000) !== 0100000
            || $before['uid'] !== 0 || ($before['mode'] & 0022) !== 0 || $before['nlink'] !== 1) {
            throw new RuntimeException('First Admin installation policy is missing or unsafe.');
        }

        $stream = @fopen(self::PATH, 'rb');
        if ($stream === false) {
            throw new RuntimeException('First Admin installation policy cannot be read.');
        }
        try {
            $opened = fstat($stream);
            if ($opened === false || $opened['dev'] !== $before['dev'] || $opened['ino'] !== $before['ino']) {
                throw new RuntimeException('First Admin installation policy changed.');
            }
            $data = stream_get_contents($stream, 4097);
        } finally {
            fclose($stream);
        }

        if (! is_string($data) || strlen($data) > 4096) {
            throw new RuntimeException('First Admin installation policy is invalid.');
        }

        $grant = json_decode($data, true, flags: JSON_THROW_ON_ERROR);
        if (! is_array($grant)) {
            throw new RuntimeException('First Admin installation policy is invalid.');
        }

        return $grant;
    }
}
