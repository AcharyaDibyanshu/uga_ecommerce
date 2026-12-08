// Dependencies
import React from 'react';
//Internals
import Products from '../Items';
import DynamicAdBanner from '../DynamicAdBanner';
import './index.css';

const App = () => (
  <div className="content">
    <DynamicAdBanner />
    <Products />
  </div>
);

export default App;
