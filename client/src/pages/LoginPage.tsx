import { useId, useState, type SubmitEvent } from 'react';
import { Link } from 'react-router';
import { authPageHref, GuestOnly, useNextPath } from '../auth/GuestOnly.tsx';
import { useAuth } from '../auth/AuthProvider.tsx';
import { TextField } from '../forms/TextField.tsx';
import { useDocumentTitle } from '../lib/document-title.ts';
import { formErrorFrom, type FormError } from '../lib/form-errors.ts';

const FIELDS = ['email', 'password'] as const;
type Field = (typeof FIELDS)[number];

function LoginForm() {
  const auth = useAuth();
  const next = useNextPath();
  const errorId = useId();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<FormError<Field> | null>(null);

  const submit = async (event: SubmitEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (pending) {
      return;
    }
    setPending(true);
    setError(null);
    try {
      // On success the auth state changes and GuestOnly redirects to next.
      await auth.login({ email, password });
    } catch (err) {
      setError(formErrorFrom(err, FIELDS));
      // A 401 does not say which field was wrong; the password is cleared, the email kept.
      setPassword('');
      setPending(false);
    }
  };

  const fieldError = (field: Field): string | undefined => (error?.field === field ? errorId : undefined);

  return (
    <section className="auth-page">
      <h1>Log in</h1>
      <form noValidate onSubmit={(event) => void submit(event)}>
        {error !== null && (
          <p id={errorId} role="alert" className="error">
            {error.message}
          </p>
        )}
        <TextField
          label="Email"
          name="email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={setEmail}
          errorId={fieldError('email')}
        />
        <TextField
          label="Password"
          name="password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={setPassword}
          errorId={fieldError('password')}
        />
        <button type="submit" disabled={pending}>
          Log in
        </button>
      </form>
      <p>
        New to ShopLite? <Link to={authPageHref('/register', next)}>Create an account</Link>
      </p>
    </section>
  );
}

export function LoginPage() {
  useDocumentTitle('Log in');
  return (
    <GuestOnly>
      <LoginForm />
    </GuestOnly>
  );
}
