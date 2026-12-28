<?php
require_once dirname(__DIR__).'/auth/ProjectAuth.php';
ProjectAuth::configure(require dirname(__DIR__).'/auth/config.php');
$user=ProjectAuth::currentUser();
header('Cache-Control: private, no-store');
header('Vary: Cookie');
header('Referrer-Policy: same-origin');
header('X-Frame-Options: SAMEORIGIN');
$url=$user ? 'https://logixy.net/webplay/client/?'.http_build_query([
    'ip'=>'play.logixy.net:3939','version'=>'26.1','username'=>$user['name'],
    'proxy'=>'https://logixy.net:443','autoConnect'=>'1','logixyLaunch'=>'1',
]) : ProjectAuth::loginUrl('/webplay/');
$title='Classic — Minecraft в браузере | Logixy';
$description='Играйте на сервере Logixy Classic прямо в браузере — на компьютере и телефоне. Без установки клиента, с вашей учётной записью проекта.';
$image='https://logixy.net/uploads/webplay/classic-social-v1.jpg';
function webplay_escape($value) { return htmlspecialchars($value,ENT_QUOTES,'UTF-8'); }
?>
<!doctype html>
<html lang="ru"><head>
<meta charset="utf-8">
<link rel="manifest" href="/webplay/client/logixy-manifest.json">
<link rel="icon" type="image/png" sizes="16x16" href="/webplay/logixy-lx-round-16.png">
<link rel="icon" type="image/png" sizes="32x32" href="/webplay/logixy-lx-round-32.png">
<link rel="apple-touch-icon" sizes="180x180" href="/webplay/logixy-lx-round-180.png">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title><?=webplay_escape($title)?></title>
<meta name="description" content="<?=webplay_escape($description)?>">
<meta name="theme-color" content="#14251f">
<link rel="canonical" href="https://logixy.net/webplay/">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Logixy">
<meta property="og:locale" content="ru_RU">
<meta property="og:url" content="https://logixy.net/webplay/">
<meta property="og:title" content="<?=webplay_escape($title)?>">
<meta property="og:description" content="<?=webplay_escape($description)?>">
<meta property="og:image" content="<?=webplay_escape($image)?>">
<meta property="og:image:secure_url" content="<?=webplay_escape($image)?>">
<meta property="og:image:type" content="image/jpeg">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="Logixy Classic — Minecraft в браузере">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="<?=webplay_escape($title)?>">
<meta name="twitter:description" content="<?=webplay_escape($description)?>">
<meta name="twitter:image" content="<?=webplay_escape($image)?>">
<meta name="twitter:image:alt" content="Logixy Classic — Minecraft в браузере">
<!-- Preview crawlers read the card; browsers immediately continue without an information screen. -->
<script>window.location.replace(<?=json_encode($url,JSON_HEX_TAG|JSON_HEX_AMP|JSON_HEX_APOS|JSON_HEX_QUOT|JSON_UNESCAPED_SLASHES|JSON_UNESCAPED_UNICODE)?>);</script>
</head><body style="margin:0;background:#14251f;color:#ecf5f0">
<noscript><p><a style="color:#92ddaf" href="<?=webplay_escape($url)?>">Продолжить в Minecraft Classic</a></p></noscript>
</body></html>
