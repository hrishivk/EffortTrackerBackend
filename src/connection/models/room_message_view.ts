import { Sequelize, Model, DataTypes } from "sequelize";

// When someone first saw a message in a room's chat, for its "Message info"
// (docs/room-chat-api.md). Written as they read, for the messages their read
// position passes over; never for their own messages.
export class RoomMessageSeen extends Model {
  public message_id!: string;
  public user_id!: string;
  public seen_at!: Date;
}

export const initRoomMessageViewModel = (sequelize: Sequelize) => {
  RoomMessageSeen.init(
    {
      message_id: {
        type: DataTypes.STRING(20),
        allowNull: false,
        primaryKey: true,
        references: { model: "room_messages", key: "id" },
        onDelete: "CASCADE",
      },
      user_id: {
        type: DataTypes.STRING(20),
        allowNull: false,
        primaryKey: true,
        references: { model: "users", key: "id" },
        onDelete: "CASCADE",
      },
      seen_at: {
        type: DataTypes.DATE,
        allowNull: false,
        defaultValue: DataTypes.NOW,
      },
    },
    {
      tableName: "room_message_views",
      underscored: true,
      sequelize,
      schema: "tracker",
      timestamps: false,
    }
  );
};

export default initRoomMessageViewModel;
