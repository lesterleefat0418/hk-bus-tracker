import { DriveBackup, mergeDriveBackups } from './google-drive.service';

describe('mergeDriveBackups', () => {
  it('keeps the most recently changed subscription and stop across devices', () => {
    const local: DriveBackup = {
      version: 1,
      subscriptions: {
        'KMB:38:O:1': { subscribed: true, updatedAt: 20 },
        'KMB:2:O:1': { subscribed: true, updatedAt: 0 },
      },
      lastStops: {
        'KMB:38:O:1': { stopId: 'stop-local', updatedAt: 30 },
      },
    };
    const remote: DriveBackup = {
      version: 1,
      subscriptions: {
        'KMB:38:O:1': { subscribed: false, updatedAt: 10 },
        'KMB:2:O:1': { subscribed: false, updatedAt: 15 },
      },
      lastStops: {
        'KMB:38:O:1': { stopId: 'stop-cloud', updatedAt: 25 },
        'KMB:2:O:1': { stopId: 'stop-other', updatedAt: 12 },
      },
    };

    expect(mergeDriveBackups(local, remote)).toEqual({
      version: 1,
      subscriptions: {
        'KMB:38:O:1': { subscribed: true, updatedAt: 20 },
        'KMB:2:O:1': { subscribed: false, updatedAt: 15 },
      },
      lastStops: {
        'KMB:38:O:1': { stopId: 'stop-local', updatedAt: 30 },
        'KMB:2:O:1': { stopId: 'stop-other', updatedAt: 12 },
      },
    });
  });
});
