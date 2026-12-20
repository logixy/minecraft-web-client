<?php
// This exact script is also used by Nginx at /webplay/api/vm/net/connect.
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
function webplay_error($status, $message) {
    http_response_code($status);
    echo json_encode(['code'=>$status, 'error'=>$message], JSON_UNESCAPED_UNICODE);
    exit;
}
if ($_SERVER['REQUEST_METHOD'] === 'GET') {
    echo json_encode(['code'=>200,'description'=>'Logixy Classic webplay','time'=>round(microtime(true)*1000),'processingTime'=>0]);
    exit;
}
if ($_SERVER['REQUEST_METHOD'] !== 'POST') webplay_error(405, 'Требуется POST');
if (($_SERVER['HTTP_ORIGIN'] ?? '') !== 'https://logixy.net'
    || stripos($_SERVER['CONTENT_TYPE'] ?? '', 'application/json') !== 0) webplay_error(403, 'Запрос отклонён');
if ((int)($_SERVER['CONTENT_LENGTH'] ?? 0) > 4096) webplay_error(413, 'Слишком большой запрос');
$raw=file_get_contents('php://input', false, null, 0, 4097);
if (strlen($raw)>4096) webplay_error(413, 'Слишком большой запрос');
$request=json_decode($raw,true);
if (!is_array($request)) webplay_error(400, 'Неверный запрос');
$host=strtolower(rtrim(trim((string)($request['host'] ?? '')), '.'));
$port=(int)($request['port'] ?? 3939);
if (!in_array($host,['play.logixy.net','s2.logixy.net','logixy.net'],true) || $port!==3939)
    webplay_error(403, 'В браузере доступен только Classic');
require_once dirname(__DIR__).'/auth/ProjectAuth.php';
ProjectAuth::configure(require dirname(__DIR__).'/auth/config.php');
$user=ProjectAuth::currentUser();
if (!$user) webplay_error(401, 'Войдите на logixy.net и откройте игру повторно');
// Read the session only; release its lock before making local service calls.
if (session_status()===PHP_SESSION_ACTIVE) session_write_close();
$private=require dirname(__DIR__,2).'/private/webplay-config.php';
function webplay_call($url, $key, array $data) {
    $curl=curl_init($url);
    curl_setopt_array($curl,[
        CURLOPT_POST=>true, CURLOPT_RETURNTRANSFER=>true, CURLOPT_CONNECTTIMEOUT=>2, CURLOPT_TIMEOUT=>5,
        CURLOPT_HTTPHEADER=>['Content-Type: application/json','Authorization: Bearer '.$key],
        CURLOPT_POSTFIELDS=>json_encode($data), CURLOPT_FOLLOWLOCATION=>false,
    ]);
    $body=curl_exec($curl);
    $status=(int)curl_getinfo($curl,CURLINFO_HTTP_CODE);
    curl_close($curl);
    $value=is_string($body)?json_decode($body,true):null;
    return [$status,$value];
}
try {
    [$status,$grant]=webplay_call('http://127.0.0.1:9275/grant',$private['siteKey'],[
        'uuid'=>$user['uuid'],'name'=>$user['name'],
    ]);
    if ($status!==200 || !is_array($grant)) webplay_error($status===429?429:503,'Вход через Gravit временно недоступен');
    // REMOTE_ADDR is set by Nginx's existing trusted-proxy configuration, not by arbitrary request headers.
    $grant['ip']=$_SERVER['REMOTE_ADDR'];
    [$status,$prepared]=webplay_call('http://127.0.0.1:8092/internal/prepare',$private['gatewayKey'],$grant);
    if ($status!==200 || empty($prepared['token'])) webplay_error(in_array($status,[429,503],true)?$status:503,'Не удалось подготовить подключение. Попробуйте позже');
    echo json_encode($prepared,JSON_UNESCAPED_SLASHES);
} catch (Throwable $error) {
    error_log('Classic webplay: local authentication service unavailable');
    webplay_error(503,'Вход в игру временно недоступен');
}
