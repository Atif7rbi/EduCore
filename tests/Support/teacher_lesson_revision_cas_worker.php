<?php

declare(strict_types=1);

use App\Models\User;
use Illuminate\Contracts\Console\Kernel as ConsoleKernel;
use Illuminate\Contracts\Http\Kernel as HttpKernel;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;

require __DIR__.'/../../vendor/autoload.php';

$app = require __DIR__.'/../../bootstrap/app.php';
$app->make(ConsoleKernel::class)->bootstrap();
$payload = json_decode(base64_decode($argv[1], true), true, 512, JSON_THROW_ON_ERROR);
$identity = DB::selectOne(
    "select current_database() as database_name, current_user as database_user,
        pg_backend_pid() as pid, current_setting('cluster_name') as cluster,
        current_setting('server_version_num')::int / 10000 as major,
        inet_server_addr() is null as local_socket,
        current_setting('transaction_isolation') as isolation",
);

if (! $app->environment('testing')
    || $identity->cluster !== 'PX-STUDIO-S2-CAS-TEST'
    || $identity->database_name !== 'sewaellf_educore_test'
    || $identity->database_user !== 'sewaellf_educore_Admin'
    || (int) $identity->major !== 16
    || $identity->local_socket !== true
    || $identity->isolation !== 'read committed') {
    throw new RuntimeException('Unexpected CAS worker database identity.');
}

$write = static function (string $file, array $data): void {
    $temporary = $file.'.tmp';
    if (file_put_contents($temporary, json_encode($data, JSON_THROW_ON_ERROR), LOCK_EX) === false
        || ! rename($temporary, $file)) {
        throw new RuntimeException('Unable to signal CAS worker state.');
    }
};
$await = static function (string $file): void {
    $deadline = microtime(true) + 8;
    while (! is_file($file)) {
        if (microtime(true) >= $deadline) {
            throw new RuntimeException('Timed out waiting for CAS worker barrier.');
        }
        usleep(10000);
    }
};

Auth::guard('web')->setUser(User::query()->findOrFail($payload['teacher_id']));
$kernel = $app->make(HttpKernel::class);
$request = static function (string $method, string $uri, ?array $body = null) use ($kernel): array {
    $request = Request::create($uri, $method, server: [
        'HTTP_ACCEPT' => 'application/json',
        'CONTENT_TYPE' => 'application/json',
    ], content: $body === null ? null : json_encode($body, JSON_THROW_ON_ERROR));
    $response = $kernel->handle($request);
    $kernel->terminate($request, $response);

    return [
        'status' => $response->getStatusCode(),
        'body' => json_decode($response->getContent(), true, 512, JSON_THROW_ON_ERROR),
    ];
};

$opened = $request('GET', $payload['uri']);
$row = $opened['body']['data'][0] ?? [];
if ($opened['status'] !== 200 || ($row['id'] ?? null) !== $payload['revision_id']
    || ! is_string($row['revision_state'] ?? null)) {
    throw new RuntimeException('Worker could not open the exact draft.');
}
$state = $row['revision_state'];
$write($payload['ready_file'], [
    'pid' => (int) $identity->pid,
    'database' => $identity->database_name,
    'user' => $identity->database_user,
]);
$await($payload['go_file']);
$hold = isset($payload['commit_file']);
if ($hold) {
    DB::beginTransaction();
}

try {
    $result = $request('PUT', $payload['uri'].'/'.$payload['revision_id'], [
        ...$payload['fields'],
        'expected_revision_state' => $state,
    ]);
    if ($hold) {
        if ($result['status'] !== 200) {
            throw new RuntimeException('First CAS worker failed: '.json_encode($result, JSON_THROW_ON_ERROR));
        }
        $write($payload['written_file'], ['status' => $result['status']]);
        $await($payload['commit_file']);
        DB::commit();
    }
    $write($payload['result_file'], $result + ['opened_state' => $state]);
} finally {
    if ($hold && DB::transactionLevel() > 0) {
        DB::rollBack();
    }
}
