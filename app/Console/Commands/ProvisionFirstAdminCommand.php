<?php

namespace App\Console\Commands;

use App\Application\Identity\ProvisionFirstAdmin;
use Illuminate\Console\Command;
use Throwable;

class ProvisionFirstAdminCommand extends Command
{
    protected $signature = 'educore:provision-first-admin
                            {name : Display name of the designated Admin}
                            {email : Email address of the designated Admin}';

    protected $description = 'Create the first Admin for an explicitly authorized nonproduction installation';

    public function handle(ProvisionFirstAdmin $provision): int
    {
        if (! $this->input->isInteractive()) {
            $this->error('First Admin provisioning requires interactive hidden input.');

            return self::FAILURE;
        }

        try {
            $provision->assertReady();
            $password = $this->secret('First Admin password', false);
            $confirmation = $this->secret('Confirm First Admin password', false);

            if (! is_string($password) || $password === ''
                || ! is_string($confirmation) || ! hash_equals($password, $confirmation)) {
                $this->error('Password confirmation failed.');

                return self::FAILURE;
            }

            $provision->execute((string) $this->argument('name'), (string) $this->argument('email'), $password);
        } catch (Throwable) {
            // Query bindings, driver diagnostics and hidden prompt responses stay private.
            $this->error('First Admin provisioning did not confirm success. Verify the authorized installation state before retrying.');

            return self::FAILURE;
        }

        $this->info('First Admin provisioned.');

        return self::SUCCESS;
    }
}
