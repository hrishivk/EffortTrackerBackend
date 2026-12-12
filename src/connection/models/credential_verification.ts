import { Sequelize, Model, DataTypes } from "sequelize";

// The emailed code that unlocks confidential credentials, one row per login
// session (the JWT's sid). A code unlocks only the session that asked for it,
// so signing in elsewhere starts locked.
export class CredentialVerification extends Model {
  public id!: string;
  public session_id!: string;
  public user_id!: string;
  // sha256 of the code, never the code itself; null once used.
  public code_hash!: string | null;
  public code_expires_at!: Date | null;
  public attempts!: number;
  // Confidential credentials stay open for this session until then.
  public unlocked_until!: Date | null;
  public created_at!: Date;
}

export const initCredentialVerificationModel = (sequelize: Sequelize) => {
  CredentialVerification.init(
    {
      id: {
        allowNull: false,
        primaryKey: true,
        type: DataTypes.STRING(20),
        defaultValue: () => "CV_" + generateAlphaNumericValue(12),
      },
      session_id: {
        type: DataTypes.STRING(64),
        allowNull: false,
      },
      user_id: {
        type: DataTypes.STRING(20),
        allowNull: false,
        references: { model: "users", key: "id" },
        onDelete: "CASCADE",
      },
      code_hash: {
        type: DataTypes.STRING(64),
        allowNull: true,
      },
      code_expires_at: {
        type: DataTypes.DATE,
        allowNull: true,
      },
      attempts: {
        type: DataTypes.INTEGER,
        allowNull: false,
        defaultValue: 0,
      },
      unlocked_until: {
        type: DataTypes.DATE,
        allowNull: true,
      },
      created_at: {
        type: DataTypes.DATE,
        defaultValue: DataTypes.NOW,
      },
    },
    {
      tableName: "credential_verifications",
      underscored: true,
      sequelize,
      schema: "tracker",
      timestamps: false,
      indexes: [{ unique: true, fields: ["session_id", "user_id"] }],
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

export default initCredentialVerificationModel;
