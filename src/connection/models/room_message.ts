import { Sequelize, Model, DataTypes } from "sequelize";

// One message in a room's group chat (docs/room-chat-api.md). Who may read and
// post is the room's own access rule, so there is no membership column here.
export class RoomMessage extends Model {
  public id!: string;
  public room_id!: string;
  public sender_id!: string;
  public body!: string;
  // The message this one answers, in the same room.
  public reply_to_id!: string | null;
  public created_at!: Date;
}

export const initRoomMessageModel = (sequelize: Sequelize) => {
  RoomMessage.init(
    {
      id: {
        allowNull: false,
        primaryKey: true,
        type: DataTypes.STRING(20),
        defaultValue: () => "RMS_" + generateAlphaNumericValue(12),
      },
      room_id: {
        type: DataTypes.STRING(20),
        allowNull: false,
        references: { model: "rooms", key: "id" },
        onDelete: "CASCADE",
      },
      sender_id: {
        type: DataTypes.STRING(20),
        allowNull: false,
        references: { model: "users", key: "id" },
        onDelete: "CASCADE",
      },
      body: {
        type: DataTypes.TEXT,
        allowNull: false,
      },
      reply_to_id: {
        type: DataTypes.STRING(20),
        allowNull: true,
        references: { model: "room_messages", key: "id" },
        onDelete: "SET NULL",
      },
      created_at: {
        type: DataTypes.DATE,
        defaultValue: DataTypes.NOW,
      },
    },
    {
      tableName: "room_messages",
      underscored: true,
      sequelize,
      schema: "tracker",
      timestamps: false,
      indexes: [{ fields: ["room_id", "created_at"] }],
    }
  );
};

function generateAlphaNumericValue(length: number): string {
  const chars =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  return Array.from({ length }, () =>
    chars.charAt(Math.floor(Math.random() * chars.length))
  ).join("");
}

export default initRoomMessageModel;
