import React from 'react';
import { useAuth0 } from '@auth0/auth0-react';

const LoginButton = () => {
  const { loginWithRedirect, isAuthenticated, isLoading } = useAuth0();

  if (isLoading || isAuthenticated) {
    return null;
  }

  return (
    <button type="button" className="nav-link" onClick={() => loginWithRedirect()}>
      Log In
    </button>
  );
};

export default LoginButton;
