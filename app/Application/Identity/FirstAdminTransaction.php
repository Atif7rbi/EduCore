<?php

namespace App\Application\Identity;

use App\Models\User;
use Illuminate\Database\Connection;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use LogicException;

/** @internal Called only inside an authorized provisioning transaction. */
final class FirstAdminTransaction
{
    public const EXISTING_ADMIN = 1;

    public const EMAIL_CONFLICT = 2;

    /** @param list<string> $reservedEmails */
    public function create(
        Connection $connection,
        string $name,
        string $email,
        string $password,
        array $reservedEmails = [],
    ): User {
        if ($connection->getDriverName() !== 'pgsql' || $connection->transactionLevel() < 1) {
            throw new LogicException('First Admin creation requires an active PostgreSQL transaction.');
        }

        $email = Str::lower(trim($email));
        $connection->select('SELECT pg_advisory_xact_lock(?)', [1322968395], false);
        $connection->statement('LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE');

        $users = User::on($connection->getName());
        if ($users->getConnection() !== $connection) {
            throw new LogicException('First Admin creation must use the locked connection.');
        }
        if ((clone $users)->where('role', 'admin')->lockForUpdate()->exists()) {
            throw new FirstAdminConflict('An Admin already exists.', self::EXISTING_ADMIN);
        }
        if ((clone $users)->whereIn(
            $connection->raw('LOWER(email)'),
            array_merge([$email], array_map(fn (string $value) => Str::lower(trim($value)), $reservedEmails)),
        )->lockForUpdate()->exists()) {
            throw new FirstAdminConflict('The email is already in use.', self::EMAIL_CONFLICT);
        }

        return $users->create([
            'name' => trim($name),
            'email' => $email,
            'password' => Hash::make($password),
            'status' => 'active',
            'role' => 'admin',
        ]);
    }
}
