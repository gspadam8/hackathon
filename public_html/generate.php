<?php
header('Content-Type: application/json');
require_once __DIR__ . '/../private/config.php';

$in = json_decode(file_get_contents('php://input'), true);
$client = trim($in['client'] ?? '');
$scope  = trim($in['scope'] ?? '');
if ($client === '' || $scope === '') {
    http_response_code(400);
    echo json_encode(['error' => 'Client name and scope are required.']);
    exit;
}

$prompt = "You write B2B proposals. Return ONLY valid JSON with keys: "
 . "title, executive_summary, challenge, solution, timeline, investment, next_steps. "
 . "No markdown, no preamble.\n\n"
 . "Client: $client\n"
 . "Audience: " . ($in['audience'] ?? '') . "\n"
 . "Proposal type: " . ($in['type'] ?? '') . "\n"
 . "Pain points and goals: " . ($in['pain'] ?? '') . "\n"
 . "Deliverables/scope: $scope\n"
 . "Timeline: " . ($in['timeline'] ?? '') . "\n"
 . "Pricing notes: " . ($in['pricing'] ?? '') . "\n"
 . "Tone: " . ($in['tone'] ?? 'formal') . "\n"
 . "Rules: do not invent prices, dates or guarantees. If pricing is missing, write a placeholder.";

$url  = 'https://generativelanguage.googleapis.com/v1beta/models/' . GEMINI_MODEL . ':generateContent';
$body = json_encode(['contents' => [['parts' => [['text' => $prompt]]]]]);

$ch = curl_init($url);
curl_setopt_array($ch, [
    CURLOPT_POST           => true,
    CURLOPT_POSTFIELDS     => $body,
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_TIMEOUT        => 60,
    CURLOPT_HTTPHEADER     => ['Content-Type: application/json', 'x-goog-api-key: ' . GEMINI_API_KEY],
]);
$res    = curl_exec($ch);
$status = curl_getinfo($ch, CURLINFO_HTTP_CODE);
curl_close($ch);

if ($res === false || $status !== 200) {
    error_log('Gemini error ' . $status . ': ' . $res);
    http_response_code(502);
    echo json_encode(['error' => 'AI service unavailable. Please try again.']);
    exit;
}

$data = json_decode($res, true);
$text = $data['candidates'][0]['content']['parts'][0]['text'] ?? '';
$text = trim(preg_replace('/^```(?:json)?|```$/m', '', $text));
$sections = json_decode($text, true);

if (!is_array($sections)) {
    http_response_code(502);
    echo json_encode(['error' => 'Could not read the AI response. Please try again.']);
    exit;
}
echo json_encode($sections);
