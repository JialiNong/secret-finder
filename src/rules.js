// Detection rules. Each regex must expose the secret as the named group
// `secret`. Rules are ordered by confidence: when two rules match overlapping
// text on the same line, the earlier rule wins.
//
// `generic: true` rules are heuristic, so their values go through the
// placeholder and entropy filters in scan.js. Provider rules do not.
// `files` limits a rule to paths that match it.

// Config files where a bare `key: value` or `key=value` is data, not code.
// In source code the same shape is usually a variable (`token: req.token`),
// so the unquoted rule is limited to these files.
const CONFIG_FILE = /(?:^|\/)\.env(?:\.[\w.-]+)?$|\.(?:ya?ml|properties|ini|cfg|conf|env)$/i;
const SENSITIVE_NAMES = 'password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|credentials?';

export const RULES = [
  {
    id: 'private-key',
    reason: 'Private key block',
    regex: /(?<secret>-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----)/g,
    redact: false, // the header itself is not secret
  },
  {
    id: 'aws-access-key-id',
    reason: 'AWS access key ID',
    regex: /\b(?<secret>(?:AKIA|ASIA|ABIA|ACCA)[0-9A-Z]{16})\b/g,
  },
  {
    id: 'aws-secret-access-key',
    reason: 'AWS secret access key',
    regex:
      /aws_?secret_?(?:access_?)?key["']?\s*[:=]\s*["']?(?<secret>[A-Za-z0-9/+=]{40})(?![A-Za-z0-9/+=])/gi,
  },
  {
    id: 'github-token',
    reason: 'GitHub token',
    regex: /\b(?<secret>(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{82})\b/g,
  },
  {
    id: 'slack-token',
    reason: 'Slack token',
    regex: /\b(?<secret>xox[abposr]-[A-Za-z0-9-]{10,})/g,
  },
  {
    id: 'slack-webhook',
    reason: 'Slack incoming webhook URL',
    regex: /(?<secret>https:\/\/hooks\.slack\.com\/services\/T[A-Za-z0-9_]+\/B[A-Za-z0-9_]+\/[A-Za-z0-9_]+)/g,
  },
  {
    id: 'stripe-secret-key',
    reason: 'Stripe live secret key',
    regex: /\b(?<secret>(?:sk|rk)_live_[A-Za-z0-9]{20,})/g,
  },
  {
    id: 'google-api-key',
    reason: 'Google API key',
    regex: /\b(?<secret>AIza[0-9A-Za-z_-]{35})(?![0-9A-Za-z_-])/g,
  },
  {
    id: 'anthropic-api-key',
    reason: 'Anthropic API key',
    regex: /\b(?<secret>sk-ant-[A-Za-z0-9_-]{20,})/g,
  },
  {
    id: 'openai-api-key',
    reason: 'OpenAI API key',
    regex: /\b(?<secret>sk-(?:proj|svcacct|admin)-[A-Za-z0-9_-]{20,}|sk-[A-Za-z0-9]{20}T3BlbkFJ[A-Za-z0-9]{20})/g,
  },
  {
    id: 'gitlab-token',
    reason: 'GitLab personal access token',
    regex: /\b(?<secret>glpat-[A-Za-z0-9_-]{20,})/g,
  },
  {
    id: 'npm-token',
    reason: 'npm access token',
    regex: /\b(?<secret>npm_[A-Za-z0-9]{36})(?![A-Za-z0-9])/g,
  },
  {
    id: 'pypi-token',
    reason: 'PyPI upload token',
    regex: /\b(?<secret>pypi-AgEIcHlwaS5vcmc[A-Za-z0-9_-]{50,})/g,
  },
  {
    id: 'sendgrid-api-key',
    reason: 'SendGrid API key',
    regex: /\b(?<secret>SG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43})(?![A-Za-z0-9_-])/g,
  },
  {
    id: 'jwt',
    reason: 'JSON Web Token',
    regex: /\b(?<secret>eyJ[A-Za-z0-9_-]{10,300}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/g,
  },
  {
    id: 'url-credentials',
    reason: 'Password embedded in a URL',
    regex: /\b[a-z][a-z0-9+.-]{0,30}:\/\/[^\s:@/"'`]+:(?<secret>[^\s:@/"'`]{3,})@[^\s/"'`]+/gi,
    generic: true,
  },
  {
    // password = "...", "apiKey": "...", token: '...'
    // Quantifiers on the key are bounded so a huge minified line cannot
    // trigger catastrophic backtracking.
    id: 'generic-assignment',
    reason: 'Hardcoded value assigned to a secret-like name',
    regex:
      /(?<key>[\w.-]{0,40}?(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|credential)[\w.-]{0,40}?)["']?\s*(?::=|=>|[:=])\s*(?<q>["'`])(?<secret>[^"'`\s]{6,})\k<q>/gi,
    generic: true,
  },
  {
    // .env / shell style: DB_PASSWORD=hunter22, optionally with a trailing
    // "# comment". Uppercase names only, so it can run on every file.
    id: 'env-assignment',
    reason: 'Hardcoded value for a secret-like environment variable',
    regex:
      /^\s*(?:export\s+)?(?<key>[A-Z0-9_]{0,40}(?:PASSWORD|PASSWD|PWD|SECRET|TOKEN|API_?KEY|ACCESS_?KEY|PRIVATE_?KEY|CREDENTIALS?)[A-Z0-9_]{0,40})\s*=\s*(?<secret>[^\s"'`#]{6,})\s*(?:#.*)?$/g,
    generic: true,
  },
  {
    // Config files only: unquoted values with any key case.
    //   password: s3cr3t        (YAML)
    //   db_password=s3cr3t      (.env, lowercase)
    //   - api_key: s3cr3t # prod
    id: 'config-assignment',
    reason: 'Hardcoded value for a secret-like key in a config file',
    files: CONFIG_FILE,
    regex: new RegExp(
      String.raw`^\s*(?:-\s+)?(?:export\s+)?(?<key>[\w.-]{0,40}?(?:${SENSITIVE_NAMES})[\w.-]{0,40}?)\s*[:=]\s*(?<secret>[^\s"'\x60#]{6,})\s*(?:#.*)?$`,
      'gi',
    ),
    generic: true,
  },
];

// File-name rules. Some secrets are whole files, often binary (keystores),
// so no content rule can see them. A change that adds or edits one of these
// is reported once per file. Templates such as .env.example are allowed.
export const PATH_RULES = [
  {
    id: 'ssh-private-key-file',
    reason: 'SSH private key file',
    regex: /(?:^|\/)id_(?:rsa|dsa|ecdsa|ed25519)$/,
  },
  {
    id: 'keystore-file',
    reason: 'Key store or certificate bundle with a private key',
    regex: /\.(?:p12|pfx|jks|keystore|bks|ppk|kdbx)$/i,
  },
  {
    id: 'credentials-file',
    reason: 'Credentials file',
    regex: /(?:^|\/)(?:\.netrc|\.pgpass|\.htpasswd|\.git-credentials|terraform\.tfstate(?:\.backup)?)$/,
  },
  {
    id: 'dotenv-file',
    reason: 'Environment file (usually holds real secrets; commit a .env.example instead)',
    regex: /(?:^|\/)\.env(?:\.(?!(?:example|sample|template|dist|defaults?)$)[\w.-]+)?$/i,
  },
];
