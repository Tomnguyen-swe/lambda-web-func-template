const reveal = document.getElementById('reveal');
if (reveal) {
  const password = document.getElementById('password');
  reveal.hidden = false;
  reveal.onclick = () => {
    const show = password.type === 'password';
    password.type = show ? 'text' : 'password';
    reveal.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
  };
}

// Keep reset credentials out of a resend request.
const resend = document.getElementById('resend');
if (resend) resend.onsubmit = event => {
  const email = document.getElementById('email');
  if (!email.reportValidity()) event.preventDefault();
  else resend.elements.email.value = email.value;
};
