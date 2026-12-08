import { Auth0Provider } from '@auth0/auth0-react';
import React from 'react';
import ReactDOM from 'react-dom';

import './index.css';

import { BrowserRouter, Route, Switch } from 'react-router-dom';

import App from './components/App';
import Cart from './components/Cart';
import BaseLayout from './components/BaseLayout';
import Women from './components/Women';
import Men from './components/Men';
import Clothes from './components/Clothes';
import Accessories from './components/Accessories';
import ShowProduct from './components/ShowProduct';
import AdminDashboard from './components/AdminDashboard';
import ActivityTrackerProvider from './analytics/ActivityTrackerProvider';
import { initGoogleTag } from './analytics/googleTag';
import registerServiceWorker from './registerServiceWorker';

initGoogleTag();

ReactDOM.render(
  <Auth0Provider
    domain={process.env.REACT_APP_AUTH0_DOMAIN}
    clientId={process.env.REACT_APP_AUTH0_CLIENT_ID}
    authorizationParams={{
      redirect_uri: window.location.origin + (process.env.PUBLIC_URL || ''),
    }}
  >
    <BrowserRouter basename={process.env.PUBLIC_URL}>
      <ActivityTrackerProvider>
        <BaseLayout>
          <Switch>
            <Route exact path="/" component={App} />
            <Route path="/cart" component={Cart} />
            <Route path="/women" component={Women} />
            <Route path="/men" component={Men} />
            <Route path="/clothes" component={Clothes} />
            <Route path="/accessories" component={Accessories} />
            <Route exact path="/products/:id" component={ShowProduct} />
            <Route path="/admin" component={AdminDashboard} />
          </Switch>
        </BaseLayout>
      </ActivityTrackerProvider>
    </BrowserRouter>
  </Auth0Provider>,
  document.getElementById('root')
);
registerServiceWorker();
