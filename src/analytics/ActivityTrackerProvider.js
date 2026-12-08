import React, { useEffect } from 'react';
import { withRouter } from 'react-router-dom';
import { useAuth0 } from '@auth0/auth0-react';
import activityTracker from './activityTracker';
import { setGoogleAnalyticsUser, trackGoogleTagPageView } from './googleTag';

const ActivityTrackerProvider = ({ location, children }) => {
  const { isAuthenticated, isLoading, user } = useAuth0();

  useEffect(function () {
    activityTracker.attach();
    return function () {
      activityTracker.recordDwellTime('unmount');
      activityTracker.flush(true);
      activityTracker.detach();
    };
  }, []);

  useEffect(
    function () {
      if (!isLoading) {
        activityTracker.setUserContext({
          isAuthenticated: isAuthenticated,
          user: user,
        });
        setGoogleAnalyticsUser({
          visitorId: activityTracker.visitorId,
          isAuthenticated: isAuthenticated,
          user: user,
        });
      }
    },
    [isAuthenticated, isLoading, user]
  );

  const fullPath = (location && location.pathname ? location.pathname : '/') +
    (location && location.search ? location.search : '');

  useEffect(
    function () {
      activityTracker.startPageTracking(fullPath);
      trackGoogleTagPageView(fullPath);
    },
    [fullPath]
  );

  return <React.Fragment>{children}</React.Fragment>;
};

export default withRouter(ActivityTrackerProvider);
