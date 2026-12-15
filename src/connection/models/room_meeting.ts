import { Sequelize, Model, DataTypes } from "sequelize";

// A Google Meet shared in a room's chat (docs/room-chat-api.md): the message
// that carries its link, and when it was marked ended. There's no Google
// integration, so "ended" is what the host (or a manager) says, or the host
// closing their meeting window. A scheduled one also has a start time, and
// the room is told when it comes.
export class RoomMeeting extends Model {
  public message_id!: string;
  public room_id!: string;
  public ended_at!: Date | null;
  public ended_by!: string | null;
  // A scheduled meeting: when it starts and its name; reminded_at is set once
  // the room has been told it's starting.
  public scheduled_for!: Date | null;
  public title!: string | null;
  public reminded_at!: Date | null;
}

export const initRoomMeetingModel = (sequelize: Sequelize) => {
  RoomMeeting.init(
    {
      message_id: {
        type: DataTypes.STRING(20),
        allowNull: false,
        primaryKey: true,
        references: { model: "room_messages", key: "id" },
        onDelete: "CASCADE",
      },
      room_id: {
        type: DataTypes.STRING(20),
        allowNull: false,
        references: { model: "rooms", key: "id" },
        onDelete: "CASCADE",
      },
      ended_at: {
        type: DataTypes.DATE,
        allowNull: true,
      },
      ended_by: {
        type: DataTypes.STRING(20),
        allowNull: true,
        references: { model: "users", key: "id" },
        onDelete: "SET NULL",
      },
      scheduled_for: {
        type: DataTypes.DATE,
        allowNull: true,
      },
      title: {
        type: DataTypes.STRING(120),
        allowNull: true,
      },
      reminded_at: {
        type: DataTypes.DATE,
        allowNull: true,
      },
    },
    {
      tableName: "room_meetings",
      underscored: true,
      sequelize,
      schema: "tracker",
      timestamps: false,
      // The scheduler's lookup: due and not yet announced.
      indexes: [{ fields: ["scheduled_for"] }],
    }
  );
};

export default initRoomMeetingModel;
