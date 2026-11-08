import { useId, useState, type SubmitEvent } from 'react';
import { Link } from 'react-router';
import { authPageHref, GuestOnly, useNextPath } from '../auth/GuestOnly.tsx';
import { useAuth } from '../auth/AuthProvider.tsx';
import { TextField } from '../forms/TextField.tsx';
import { useDocumentTitle } from '../lib/document-title.ts';
import { formErrorFrom, type FormError } from '../lib/form-errors.ts';

const FIELDS = ['firstName', 'lastName', 'email', 'password'] as const;
type Field = (typeof FIELDS)[number];

function RegisterForm() {
  const auth = useAuth();
  const next = useNextPath();
  const errorId = useId();
  const [values, setValues] = useState<Record<Field, string>>({ firstName: '', lastName: '', email: '', password: '' });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<FormError<Field> | null>(null);

  const set = (field: Field) => (value: string) => {
    setValues((current) => ({ ...current, [field]: value }));
  };

  const submit = async (event: SubmitEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (pending) {
      return;
    }
    setPending(true);
    setError(null);
    try {
      // On success the auth state changes and GuestOnly redirects to next.
      await auth.register(values);
    } catch (err) {
      setError(formErrorFrom(err, FIELDS));
      setPending(false);
    }
  };

  const fieldError = (field: Field): string | undefined => (error?.field === field ? errorId : undefined);

  return (
    <section className="auth-page">
      <h1>Register</h1>
      <form noValidate onSubmit={(event) => void submit(event)}>
        {error !== null && (
          <p id={errorId} role="alert" className="error">
            {error.message}
          </p>
        )}
        <TextField
          label="First name"
          name="firstName"
          type="text"
          autoComplete="given-name"
          value={values.firstName}
          onChange={set('firstName')}
          errorId={fieldError('firstName')}
        />
        <TextField
          label="Last name"
          name="lastName"
          type="text"
          autoComplete="family-name"
          value={values.lastName}
          onChange={set('lastName')}
          errorId={fieldError('lastName')}
        />
        <TextField
          label="Email"
          name="email"
          type="email"
          autoComplete="email"
          value={values.email}
          onChange={set('email')}
          errorId={fieldError('email')}
        />
        <TextField
          label="Password"
          name="password"
          type="password"
          autoComplete="new-password"
          value={values.password}
          onChange={set('password')}
          errorId={fieldError('password')}
        />
        <button type="submit" disabled={pending}>
          Create account
        </button>
      </form>
      <p>
        Already have an account? <Link to={authPageHref('/login', next)}>Log in instead</Link>
      </p>
    </section>
  );
}

export function RegisterPage() {
  useDocumentTitle('Register');
  return (
    <GuestOnly>
      <RegisterForm />
    </GuestOnly>
  );
}
