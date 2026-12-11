export type ParticipantNotification = {
  id: string;
  kind: "announcement" | "schedule" | "result" | "payment";
  title: string;
  body: string;
  important: boolean;
  published_at: string;
  link: "/dashboard/payment" | "/dashboard/pass" | "/dashboard/round-one" | "/dashboard/submission" | null;
  deadline: string | null;
  read_at: string | null;
};

export type ParticipantNotificationPage = {
  items: ParticipantNotification[];
  unread: number;
  hasMore: boolean;
};
