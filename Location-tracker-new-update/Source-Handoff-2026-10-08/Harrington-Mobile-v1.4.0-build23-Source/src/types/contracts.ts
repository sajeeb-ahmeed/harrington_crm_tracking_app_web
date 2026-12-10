export type Account = {
  id: string;
  employeeId?: string;
  email: string;
  name: string;
  role: string;
  photoKey?: string | null;
  phone?: string;
  location?: string;
  territory?: string;
  designation?: string;
  department?: string;
  about?: string;
  bio?: string;
};

export type WorkSession = {
  id: string;
  status: "OPEN" | "CLOSED";
  closureType: "MANUAL" | "AUTO_CLOSED";
  checkInTime: string;
  checkOutTime: string | null;
  workingSeconds: number;
};

export type TrackingSession = {
  id: string;
  intervalSeconds: number;
  minimumMovementMeters: number;
  status: "ACTIVE";
};

export type AttendanceState = {
  generatedAt: string;
  tracking: TrackingSession | null;
  today: {
    date: string;
    workingSeconds: number;
    checkedIn: boolean;
    activeSince: string | null;
    activeSessionId: string | null;
    deviceId: string | null;
    sessions: WorkSession[];
  };
};

export type WorkHours = {
  start: string;
  end: string;
  days: number[];
  timezone: string;
};

export type Geofence = {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  radiusMeters: number;
};

export type TrackingConfig = {
  mode: "SHIFT_BOUNDED" | "WORK_HOURS_GEOFENCE";
  workHours: WorkHours;
  geofences: Geofence[];
  intervalSeconds: number;
  minimumMovementMeters: number;
};

export type CapturedPosition = {
  latitude: number;
  longitude: number;
  accuracy: number;
  capturedAt: string;
  placeLabel?: string | null;
  positionSource: "gps" | "network";
  foreground: boolean;
  speedMetersPerSecond?: number | null;
  headingDegrees?: number | null;
  isMocked?: boolean;
};
