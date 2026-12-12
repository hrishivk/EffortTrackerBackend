import { Sequelize, Model, DataTypes } from "sequelize";

// One direct message between two people (docs/chat-api.md). A conversation is
// just the pair, so there is no conversation table.
export class ChatMessage extends Model {
  public id!: string;
  public sender_id!: string;
  public recipient_id!: string;
  public body!: string;
  // The message this one answers, in the same conversation.
  public reply_to_id!: string | null;
  // When the recipient opened the conversation after it arrived.
  public read_at!: Date | null;
  public created_at!: Date;
}

export const initChatMessageModel = (sequelize: Sequelize) => {
  ChatMessage.init(
    {
      id: {
        allowNull: false,
        primaryKey: true,
        type: DataTypes.STRING(20),
        defaultValue: () => "CM_" + generateAlphaNumericValue(12),
      },
      sender_id: {
        type: DataTypes.STRING(20),
        allowNull: false,
        references: { model: "users", key: "id" },
        onDelete: "CASCADE",
      },
      recipient_id: {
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
        references: { model: "chat_messages", key: "id" },
        onDelete: "SET NULL",
      },
      read_at: {
        type: DataTypes.DATE,
        allowNull: true,
      },
      created_at: {
        type: DataTypes.DATE,
        defaultValue: DataTypes.NOW,
      },
    },
    {
      tableName: "chat_messages",
      underscored: true,
      sequelize,
      schema: "tracker",
      timestamps: false,
      indexes: [
        { fields: ["sender_id", "recipient_id", "created_at"] },
        { fields: ["recipient_id", "read_at"] },
      ],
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

export default initChatMessageModel;
