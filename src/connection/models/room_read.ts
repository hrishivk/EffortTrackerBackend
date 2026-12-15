import { Sequelize, Model, DataTypes } from "sequelize";

// How far each person has read a room's chat (docs/room-chat-api.md): one row
// per person per room, moved forward while they have the chat open. The chat
// shows each reader's face under the last message they've seen.
export class RoomRead extends Model {
  public room_id!: string;
  public user_id!: string;
  public last_read_at!: Date;
}

export const initRoomReadModel = (sequelize: Sequelize) => {
  RoomRead.init(
    {
      room_id: {
        type: DataTypes.STRING(20),
        allowNull: false,
        primaryKey: true,
        references: { model: "rooms", key: "id" },
        onDelete: "CASCADE",
      },
      user_id: {
        type: DataTypes.STRING(20),
        allowNull: false,
        primaryKey: true,
        references: { model: "users", key: "id" },
        onDelete: "CASCADE",
      },
      last_read_at: {
        type: DataTypes.DATE,
        allowNull: false,
        defaultValue: DataTypes.NOW,
      },
    },
    {
      tableName: "room_reads",
      underscored: true,
      sequelize,
      schema: "tracker",
      timestamps: false,
    }
  );
};

export default initRoomReadModel;
