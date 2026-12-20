<?php
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
function report_response($status) {
    http_response_code($status);
    echo json_encode(['status'=>$status]);
    exit;
}
if ($_SERVER['REQUEST_METHOD']!=='POST') report_response(405);
if (($_SERVER['HTTP_ORIGIN'] ?? '')!=='https://logixy.net'
    || stripos($_SERVER['CONTENT_TYPE'] ?? '', 'application/json')!==0) report_response(403);
if ((int)($_SERVER['CONTENT_LENGTH'] ?? 0)>8192) report_response(413);
$raw=file_get_contents('php://input',false,null,0,8193);
if (strlen($raw)>8192) report_response(413);
$report=json_decode($raw,true);
if (!is_array($report)) report_response(400);
require_once dirname(__DIR__).'/auth/ProjectAuth.php';
ProjectAuth::configure(require dirname(__DIR__).'/auth/config.php');
$user=ProjectAuth::currentUser();
if (!$user) report_response(401);
if (session_status()===PHP_SESSION_ACTIVE) session_write_close();
$private=require dirname(__DIR__,2).'/private/webplay-config.php';
$curl=curl_init('http://127.0.0.1:8092/internal/client-report');
curl_setopt_array($curl,[
    CURLOPT_POST=>true,CURLOPT_RETURNTRANSFER=>true,CURLOPT_CONNECTTIMEOUT=>1,CURLOPT_TIMEOUT=>3,
    CURLOPT_FOLLOWLOCATION=>false,
    CURLOPT_HTTPHEADER=>['Content-Type: application/json','Authorization: Bearer '.$private['gatewayKey']],
    CURLOPT_POSTFIELDS=>json_encode(['name'=>$user['name'],'uuid'=>$user['uuid'],'report'=>$report]),
]);
curl_exec($curl);
$status=(int)curl_getinfo($curl,CURLINFO_HTTP_CODE);
curl_close($curl);
report_response(in_array($status,[202,400,429],true)?$status:503);
