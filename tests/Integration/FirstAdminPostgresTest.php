<?php

namespace Tests\Integration;

use App\Application\Identity\FirstAdminAuthorization;
use App\Application\Identity\FirstAdminConflict;
use App\Application\Identity\FirstAdminTransaction;
use App\Application\Identity\RegisterStudent;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use RuntimeException;
use Tests\TestCase;
use Throwable;

/**
 * Explicit integration target only. Requires a fresh migrated PostgreSQL 16
 * test database and least-privileged app role. The operator disposes of it.
 */
class FirstAdminPostgresTest extends TestCase
{
    protected function setUp(): void
    {
        if (getenv('EDUCORE_FIRST_ADMIN_CORE_TEST') !== '1') {
            $this->markTestSkipped('Requires explicit authorization and a disposable PostgreSQL 16 fixture.');
        }
        foreach ([
            'DB_DATABASE' => 'educore_first_admin_test',
            'DB_USERNAME' => 'educore_first_admin_test_app',
        ] as $key => $expected) {
            if (getenv($key) !== $expected) {
                self::fail('Disposable fixture environment mismatch: '.$key);
            }
        }
        parent::setUp();
    }

    public function test_conflicts_and_two_independent_provisioners(): void
    {
        $this->assertTrue(function_exists('pcntl_fork'), 'Requires Linux PHP with pcntl.');

        $address = getenv('EDUCORE_FIRST_ADMIN_TEST_ADDRESS');
        $port = getenv('DB_PORT');
        $this->assertNotFalse(filter_var($address, FILTER_VALIDATE_IP));
        $this->assertNotFalse(filter_var($port, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1, 'max_range' => 65535]]));
        app(FirstAdminAuthorization::class)->assertLiveIdentity(DB::connection(), [
            'database' => 'educore_first_admin_test',
            'role' => 'educore_first_admin_test_app',
            'address' => $address,
            'port' => (int) $port,
        ]);
        $this->assertSame(0, User::query()->count(), 'Requires a freshly migrated, empty users table.');

        $adminPassword = 'A!'.bin2hex(random_bytes(16));
        $this->assertThrows(function () use ($adminPassword): void {
            DB::transaction(function () use ($adminPassword): void {
                app(FirstAdminTransaction::class)->create(DB::connection(), 'Rollback Admin', 'rollback@example.test', $adminPassword);
                throw new RuntimeException('Fixture error after Admin insert.');
            });
        }, RuntimeException::class, 'Fixture error after Admin insert.');
        $this->assertFalse(User::query()->where('role', 'admin')->exists());

        $studentPassword = 'T!'.bin2hex(random_bytes(16));
        $student = app(RegisterStudent::class)->register([
            'name' => 'Isolated Trial Student',
            'email' => 'fixture-student@example.test',
            'password' => $studentPassword,
        ]);
        try {
            $this->provision('Conflict', 'FIXTURE-STUDENT@example.test', $adminPassword);
            $this->fail('Case-insensitive email conflict was not rejected.');
        } catch (FirstAdminConflict $exception) {
            $this->assertSame('The email is already in use.', $exception->getMessage());
        }
        $this->assertSame('student', $student->refresh()->role);

        // Never inherit an open PostgreSQL socket across fork.
        DB::purge('pgsql');
        $workers = [];
        try {
            foreach (['first@example.test', 'second@example.test'] as $email) {
                $gate = stream_socket_pair(STREAM_PF_UNIX, STREAM_SOCK_STREAM, STREAM_IPPROTO_IP);
                $this->assertIsArray($gate);
                [$parent, $child] = $gate;
                $pid = pcntl_fork();
                if ($pid === -1) {
                    fclose($parent);
                    fclose($child);
                    $this->fail('Unable to fork a provisioning worker.');
                }
                if ($pid === 0) {
                    fclose($parent);
                    foreach ($workers as [, $inherited]) {
                        fclose($inherited);
                    }
                    stream_set_timeout($child, 10);
                    try {
                        $backend = (string) DB::scalar('SELECT pg_backend_pid()');
                        fwrite($child, $backend."\n");
                        if (fread($child, 1) !== 'G') {
                            exit(2);
                        }
                        fclose($child);
                        $this->provision('Trial Admin', $email, $adminPassword);
                        exit(0);
                    } catch (FirstAdminConflict $exception) {
                        exit($exception->getCode() === FirstAdminTransaction::EXISTING_ADMIN ? 10 : 2);
                    } catch (Throwable) {
                        exit(2);
                    }
                }
                fclose($child);
                $workers[] = [$pid, $parent];
            }

            $backends = [];
            foreach ($workers as [, $gate]) {
                stream_set_timeout($gate, 10);
                $backend = trim((string) fgets($gate, 24));
                $this->assertMatchesRegularExpression('/^[1-9][0-9]*$/', $backend);
                $backends[] = (int) $backend;
            }
            DB::beginTransaction();
            DB::select('SELECT pg_advisory_xact_lock(?)', [1322968395], false);
            foreach ($workers as [, $gate]) {
                $this->assertSame(1, fwrite($gate, 'G'));
            }
            $parentPid = DB::scalar('SELECT pg_backend_pid()');
            $deadline = microtime(true) + 3;
            do {
                $waiting = array_filter($backends, fn (int $pid) => (int) DB::scalar(
                    'SELECT CASE WHEN ?::int = ANY(pg_blocking_pids(?::int)) THEN 1 ELSE 0 END',
                    [$parentPid, $pid],
                ) === 1);
                if (count($waiting) === 2) {
                    break;
                }
                usleep(20_000);
            } while (microtime(true) < $deadline);
            $this->assertCount(2, $waiting, 'Both workers must reach the database lock before release.');
            DB::commit();
        } finally {
            if (DB::transactionLevel() > 0) {
                DB::rollBack();
            }
            foreach ($workers as [, $gate]) {
                fclose($gate);
            }
            $exitCodes = [];
            foreach ($workers as [$pid]) {
                $waited = pcntl_waitpid($pid, $status);
                $exitCodes[] = $waited === $pid && pcntl_wifexited($status)
                    ? pcntl_wexitstatus($status)
                    : -1;
            }
        }

        sort($exitCodes);
        $this->assertSame([0, 10], $exitCodes);
        $admin = User::query()->where('role', 'admin')->sole();
        $this->assertSame('active', $admin->status);
        $this->assertTrue(Hash::check($adminPassword, $admin->password));
        $this->assertContains($admin->email, ['first@example.test', 'second@example.test']);

        $this->expectException(FirstAdminConflict::class);
        $this->expectExceptionCode(FirstAdminTransaction::EXISTING_ADMIN);
        $this->provision('Retry Admin', 'retry@example.test', $adminPassword);
    }

    private function provision(string $name, string $email, string $password): void
    {
        DB::transaction(function () use ($name, $email, $password): void {
            DB::statement('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
            DB::statement("SET LOCAL lock_timeout = '5s'");
            app(FirstAdminTransaction::class)->create(DB::connection(), $name, $email, $password);
        });
    }
}
