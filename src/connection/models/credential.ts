import { Sequelize, Model, DataTypes } from "sequelize";

// One saved credential in a person's vault. Only its owner ever reads it -
// not SP, not their AM. username, secret and notes are AES-GCM ciphertext
// (utils/vaultCrypto); title and url stay plain so the list can show them
// without decrypting anything.
export class Credential extends Model {
  public id!: string;
  public owner_id!: string;
  public project_id!: string | null;
  public title!: string;
  public url!: string | null;
  public username_enc!: string | null;
  public secret_enc!: string;
  public notes_enc!: string | null;
  // Revealing, editing or deleting it needs an emailed code first.
  public is_confidential!: boolean;
  public created_at!: Date;
  public updated_at!: Date;
}

export const initCredentialModel = (sequelize: Sequelize) => {
  Credential.init(
    {
      id: {
        allowNull: false,
        primaryKey: true,
        type: DataTypes.STRING(20),
        defaultValue: () => "CR_" + generateAlphaNumericValue(12),
      },
      owner_id: {
        type: DataTypes.STRING(20),
        allowNull: false,
        references: { model: "users", key: "id" },
        onDelete: "CASCADE",
      },
      project_id: {
        type: DataTypes.STRING(20),
        allowNull: true,
        references: { model: "projects", key: "id" },
        onDelete: "SET NULL",
      },
      title: {
        type: DataTypes.STRING(150),
        allowNull: false,
      },
      url: {
        type: DataTypes.STRING(500),
        allowNull: true,
      },
      username_enc: {
        type: DataTypes.TEXT,
        allowNull: true,
      },
      secret_enc: {
        type: DataTypes.TEXT,
        allowNull: false,
      },
      notes_enc: {
        type: DataTypes.TEXT,
        allowNull: true,
      },
      is_confidential: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
      },
      created_at: {
        type: DataTypes.DATE,
        defaultValue: DataTypes.NOW,
      },
      updated_at: {
        type: DataTypes.DATE,
        defaultValue: DataTypes.NOW,
      },
    },
    {
      tableName: "credentials",
      underscored: true,
      sequelize,
      schema: "tracker",
      timestamps: false,
      indexes: [{ fields: ["owner_id"] }],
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

export default initCredentialModel;
