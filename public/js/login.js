async function init() {
  const res = await fetch('/api/config');
  const config = await res.json();

  const ssoBox = document.getElementById('sso-buttons');
  if (config.googleEnabled) {
    ssoBox.innerHTML += `<a href="/auth/google">Continue with Google</a>`;
  }
  if (config.microsoftEnabled) {
    ssoBox.innerHTML += `<a href="/auth/microsoft">Continue with Microsoft</a>`;
  }
  if (!config.googleEnabled && !config.microsoftEnabled) {
    ssoBox.innerHTML = `<p class="muted small">No SSO provider configured yet. Add Google/Microsoft OAuth credentials in .env — see README.</p>`;
  }

  if (config.devLoginEnabled) {
    document.getElementById('dev-login').style.display = 'block';
  }
}

document.getElementById('dev-login-btn')?.addEventListener('click', async () => {
  const email = document.getElementById('dev-email').value.trim();
  const name = document.getElementById('dev-name').value.trim();
  const errorEl = document.getElementById('login-error');
  errorEl.textContent = '';

  if (!email) {
    errorEl.textContent = 'Email is required';
    return;
  }

  const res = await fetch('/auth/dev-login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, name }),
  });

  if (res.ok) {
    window.location.href = '/';
  } else {
    const data = await res.json().catch(() => ({}));
    errorEl.textContent = data.error || 'Login failed';
  }
});

init();
