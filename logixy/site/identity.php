<?php
// UI identity only. connect.php/gateway remain the authentication authority.
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: private, no-store, max-age=0');
header('Vary: Cookie, Sec-Fetch-Site');
header('X-Content-Type-Options: nosniff');
header('Cross-Origin-Resource-Policy: same-origin');
header("Content-Security-Policy: default-src 'none'; frame-ancestors 'none'");
header('Referrer-Policy: no-referrer');

function webplay_identity_error($status) {
    http_response_code($status);
    echo json_encode(['error'=>'identity_unavailable']);
    exit;
}

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'GET') {
    header('Allow: GET');
    webplay_identity_error(405);
}
// Only fetches from our own origin, not sibling subdomains, script includes,
// navigations, JSONP or clients without Fetch Metadata. No CORS opt-in.
if (($_SERVER['HTTP_SEC_FETCH_SITE'] ?? '') !== 'same-origin'
    || !in_array($_SERVER['HTTP_SEC_FETCH_DEST'] ?? '', ['', 'empty'], true)
    || (isset($_SERVER['HTTP_ORIGIN']) && $_SERVER['HTTP_ORIGIN'] !== 'https://logixy.net')) {
    webplay_identity_error(403);
}

require_once dirname(__DIR__).'/auth/ProjectAuth.php';
ProjectAuth::configure(require dirname(__DIR__).'/auth/config.php');
$user=ProjectAuth::currentUser();
if (session_status()===PHP_SESSION_ACTIVE) session_write_close();
if (!$user || !is_string($user['name'] ?? null) || $user['name']==='') webplay_identity_error(401);
// No tokens, UUIDs, grants, cookie values, or user-supplied identity parameters.
echo json_encode(['name'=>$user['name']], JSON_UNESCAPED_UNICODE | JSON_HEX_TAG | JSON_HEX_AMP);
