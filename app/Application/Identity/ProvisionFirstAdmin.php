<?php

namespace App\Application\Identity;

use App\Application\Support\TransactionManager;
use Illuminate\Support\Facades\Validator;
use Illuminate\Support\Str;
use Illuminate\Validation\Rules\Password;
use RuntimeException;

class ProvisionFirstAdmin
{
    public function __construct(
        private readonly FirstAdminAuthorization $authorization,
        private readonly FirstAdminTransaction $firstAdmin,
        private readonly TransactionManager $transactions,
    ) {}

    public function assertReady(): void
    {
        $grant = $this->authorization->authorize();
        $this->authorization->assertLiveIdentity($this->authorization->connection($grant), $grant);
    }

    public function execute(string $name, string $email, string $password): void
    {
        $grant = $this->authorization->authorize();
        $connection = $this->authorization->connection($grant);
        $name = trim($name);
        $email = Str::lower(trim($email));
        if (Validator::make(compact('name', 'email', 'password'), [
            'name' => ['required', 'string', 'max:255'],
            'email' => ['required', 'email:rfc', 'max:255'],
            'password' => ['required', 'string', Password::min(12)->mixedCase()->numbers()->symbols()],
        ])->fails() || strlen($password) > 72 || str_contains($password, "\0")) {
            throw new RuntimeException('Invalid first Admin credentials.');
        }

        $this->transactions->run(function () use ($connection, $grant, $name, $email, $password): void {
            // Once the winner releases the lock, the next statement must see its commit.
            $connection->statement('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
            $connection->statement("SET LOCAL lock_timeout = '5s'");
            $this->authorization->assertLiveIdentity($connection, $grant);
            $this->firstAdmin->create($connection, $name, $email, $password);
        });
    }
}
