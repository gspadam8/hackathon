<?php
header('Content-Type: application/json');
require_once __DIR__ . '/../private/config.php';

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    http_response_code(405);
    echo json_encode(['error' => 'Use POST.']);
    exit;
}

$in      = json_decode(file_get_contents('php://input'), true);
$toEmail = trim($in['to_email'] ?? '');
$toName  = trim($in['to_name'] ?? '');
$title   = trim($in['title'] ?? 'Proposal');
$s       = $in['sections'] ?? [];

if (!filter_var($toEmail, FILTER_VALIDATE_EMAIL)) {
    http_response_code(400);
    echo json_encode(['error' => 'Enter a valid client email address.']);
    exit;
}
if (!is_array($s) || empty($s['executive_summary'])) {
    http_response_code(400);
    echo json_encode(['error' => 'The proposal is empty. Generate it first.']);
    exit;
}

$e = fn($v) => nl2br(htmlspecialchars((string)$v, ENT_QUOTES, 'UTF-8'));
$block = function ($heading, $text) use ($e) {
    return '<h2 style="font-size:16px;color:#1d4ed8;text-transform:uppercase;margin:24px 0 6px;">'
         . htmlspecialchars($heading, ENT_QUOTES, 'UTF-8') . '</h2>'
         . '<p style="font-size:15px;line-height:1.6;color:#111827;margin:0;">' . $e($text) . '</p>';
};

$html = '<div style="font-family:Arial,Helvetica,sans-serif;max-width:640px;margin:0 auto;padding:24px;color:#111827;">'
      . '<h1 style="font-size:24px;border-bottom:3px solid #1d4ed8;padding-bottom:10px;">' . $e($title) . '</h1>'
      . $block('Executive Summary',            $s['executive_summary'] ?? '')
      . $block('Understanding Your Challenge', $s['challenge'] ?? '')
      . $block('Proposed Solution',            $s['solution'] ?? '')
      . $block('Phased Timeline',              $s['timeline'] ?? '')
      . $block('Investment & Terms',           $s['investment'] ?? '')
      . $block('Recommended Next Steps',       $s['next_steps'] ?? '')
      . '<p style="font-size:12px;color:#6b7280;margin-top:32px;">Sent with ProposalForge AI</p>'
      . '</div>';

$payload = [
    'sender'      => ['name' => BREVO_SENDER_NAME, 'email' => BREVO_SENDER_EMAIL],
    'to'          => [['email' => $toEmail, 'name' => $toName ?: $toEmail]],
    'subject'     => 'Proposal: ' . $title,
    'htmlContent' => $html,
];

$ch = curl_init('https://api.brevo.com/v3/smtp/email');
curl_setopt_array($ch, [
    CURLOPT_POST           => true,
    CURLOPT_POSTFIELDS     => json_encode($payload),
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_TIMEOUT        => 30,
    CURLOPT_HTTPHEADER     => ['Content-Type: application/json', 'accept: application/json', 'api-key: ' . BREVO_API_KEY],
]);
$res    = curl_exec($ch);
$status = curl_getinfo($ch, CURLINFO_HTTP_CODE);
$err    = curl_error($ch);
curl_close($ch);

if ($res === false) {
    error_log('Brevo connection error: ' . $err);
    http_response_code(502);
    echo json_encode(['error' => 'Could not reach the email service. Try again.']);
    exit;
}
if ($status < 200 || $status >= 300) {
    error_log('Brevo error ' . $status . ': ' . $res);
    http_response_code(502);
    echo json_encode(['error' => 'The email could not be sent. Check the sender is verified and try again.']);
    exit;
}
echo json_encode(['ok' => true, 'message' => 'Proposal sent to ' . $toEmail]);
