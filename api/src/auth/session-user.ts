export interface SessionUser {
  id: string;
  email: string;
  name: string;
  picture: string | null;
  googlePicture: string | null;
}

export interface ProfileUpdate {
  name: string;
  usePicture: boolean;
}
