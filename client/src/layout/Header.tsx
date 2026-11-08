import { useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router';
import { errorMessage } from '../api/client.ts';
import { useAuth } from '../auth/AuthProvider.tsx';
import { useCartCount } from '../cart/CartCountProvider.tsx';

function cartLabel(count: number | null): string {
  if (count === null) {
    return 'Cart';
  }
  return `Cart, ${String(count)} ${count === 1 ? 'item' : 'items'}`;
}

function AccountArea() {
  const auth = useAuth();
  const navigate = useNavigate();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (auth.status === 'anonymous') {
    return (
      <div className="account">
        <NavLink to="/login">Log in</NavLink>
        <NavLink to="/register">Register</NavLink>
      </div>
    );
  }
  if (auth.status !== 'authenticated' || auth.customer === null) {
    return <div className="account" />;
  }

  const logout = async (): Promise<void> => {
    setPending(true);
    setError(null);
    try {
      await auth.logout();
      await navigate('/');
    } catch (err) {
      // The server may still have a valid session: stay signed in.
      setError(`Could not log out. ${errorMessage(err)}`);
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="account">
      <p>Signed in as {auth.customer.firstName}</p>
      <button type="button" onClick={() => void logout()} disabled={pending}>
        Log out
      </button>
      {error !== null && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </div>
  );
}

export function Header() {
  const { count } = useCartCount();

  return (
    <header className="site-header">
      <Link to="/" className="brand">
        ShopLite
      </Link>
      <nav aria-label="Main">
        <NavLink to="/" end>
          Catalogue
        </NavLink>
        <NavLink to="/cart" aria-label={cartLabel(count)}>
          {count === null ? 'Cart' : `Cart (${String(count)})`}
        </NavLink>
        <NavLink to="/orders">Orders</NavLink>
      </nav>
      <AccountArea />
    </header>
  );
}
