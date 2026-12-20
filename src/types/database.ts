// GENERATED FILE — do not edit by hand.
// Source: supabase/migrations/* (schema v2).
// Regenerate with: supabase/scripts/gen-types.sh

export type Json = string | number | boolean | null | {
    [key: string]: Json | undefined;
} | Json[];
export type Database = {
    "public": {
        Tables: {
            "budgets": {
                Row: {
                    "category_id": string;
                    "created_at": string;
                    "id": string;
                    "monthly_limit": number;
                    "updated_at": string;
                    "user_id": string;
                };
                ComputedFields: never;
                Insert: {
                    "category_id": string;
                    "created_at"?: string;
                    "id"?: string;
                    "monthly_limit": number;
                    "updated_at"?: string;
                    "user_id": string;
                };
                Update: {
                    "category_id"?: string;
                    "created_at"?: string;
                    "id"?: string;
                    "monthly_limit"?: number;
                    "updated_at"?: string;
                    "user_id"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "budgets_category_id_fkey";
                        columns: [
                            "category_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "categories";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "budgets_user_id_fkey";
                        columns: [
                            "user_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "profiles";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "categories": {
                Row: {
                    "created_at": string;
                    "created_by": string | null;
                    "icon": string;
                    "id": string;
                    "name": string;
                    "space_id": string | null;
                };
                ComputedFields: never;
                Insert: {
                    "created_at"?: string;
                    "created_by"?: string | null;
                    "icon": string;
                    "id"?: string;
                    "name": string;
                    "space_id"?: string | null;
                };
                Update: {
                    "created_at"?: string;
                    "created_by"?: string | null;
                    "icon"?: string;
                    "id"?: string;
                    "name"?: string;
                    "space_id"?: string | null;
                };
                Relationships: [
                    {
                        foreignKeyName: "categories_created_by_fkey";
                        columns: [
                            "created_by"
                        ];
                        isOneToOne: false;
                        referencedRelation: "profiles";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "categories_space_id_fkey";
                        columns: [
                            "space_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "spaces";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "expense_splits": {
                Row: {
                    "amount_owed": number;
                    "expense_id": string;
                    "space_id": string;
                    "user_id": string;
                };
                ComputedFields: never;
                Insert: {
                    "amount_owed": number;
                    "expense_id": string;
                    "space_id": string;
                    "user_id": string;
                };
                Update: {
                    "amount_owed"?: number;
                    "expense_id"?: string;
                    "space_id"?: string;
                    "user_id"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "expense_splits_expense_space_fkey";
                        columns: [
                            "expense_id",
                            "space_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "expenses";
                        referencedColumns: [
                            "id",
                            "space_id"
                        ];
                    },
                    {
                        foreignKeyName: "expense_splits_space_id_fkey";
                        columns: [
                            "space_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "spaces";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "expense_splits_user_id_fkey";
                        columns: [
                            "user_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "profiles";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "expenses": {
                Row: {
                    "amount": number;
                    "category_id": string;
                    "client_request_id": string;
                    "created_at": string;
                    "created_by": string;
                    "date": string;
                    "id": string;
                    "notes": string | null;
                    "notified_at": string | null;
                    "paid_by": string;
                    "source": Database["public"]['Enums']["expense_source"];
                    "space_id": string;
                    "title": string;
                    "updated_at": string;
                };
                ComputedFields: never;
                Insert: {
                    "amount": number;
                    "category_id": string;
                    "client_request_id": string;
                    "created_at"?: string;
                    "created_by": string;
                    "date": string;
                    "id"?: string;
                    "notes"?: string | null;
                    "notified_at"?: string | null;
                    "paid_by": string;
                    "source"?: Database["public"]['Enums']["expense_source"];
                    "space_id": string;
                    "title": string;
                    "updated_at"?: string;
                };
                Update: {
                    "amount"?: number;
                    "category_id"?: string;
                    "client_request_id"?: string;
                    "created_at"?: string;
                    "created_by"?: string;
                    "date"?: string;
                    "id"?: string;
                    "notes"?: string | null;
                    "notified_at"?: string | null;
                    "paid_by"?: string;
                    "source"?: Database["public"]['Enums']["expense_source"];
                    "space_id"?: string;
                    "title"?: string;
                    "updated_at"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "expenses_category_id_fkey";
                        columns: [
                            "category_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "categories";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "expenses_created_by_fkey";
                        columns: [
                            "created_by"
                        ];
                        isOneToOne: false;
                        referencedRelation: "profiles";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "expenses_paid_by_fkey";
                        columns: [
                            "paid_by"
                        ];
                        isOneToOne: false;
                        referencedRelation: "profiles";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "expenses_space_id_fkey";
                        columns: [
                            "space_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "spaces";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "profiles": {
                Row: {
                    "avatar": string;
                    "created_at": string;
                    "deleted_at": string | null;
                    "display_name": string | null;
                    "id": string;
                    "onboarding_completed_at": string | null;
                    "onboarding_shared_space_id": string | null;
                    "push_details": boolean;
                    "updated_at": string;
                    "usage_intent": Database["public"]['Enums']["usage_intent"] | null;
                };
                ComputedFields: never;
                Insert: {
                    "avatar"?: string;
                    "created_at"?: string;
                    "deleted_at"?: string | null;
                    "display_name"?: string | null;
                    "id": string;
                    "onboarding_completed_at"?: string | null;
                    "onboarding_shared_space_id"?: string | null;
                    "push_details"?: boolean;
                    "updated_at"?: string;
                    "usage_intent"?: Database["public"]['Enums']["usage_intent"] | null;
                };
                Update: {
                    "avatar"?: string;
                    "created_at"?: string;
                    "deleted_at"?: string | null;
                    "display_name"?: string | null;
                    "id"?: string;
                    "onboarding_completed_at"?: string | null;
                    "onboarding_shared_space_id"?: string | null;
                    "push_details"?: boolean;
                    "updated_at"?: string;
                    "usage_intent"?: Database["public"]['Enums']["usage_intent"] | null;
                };
                Relationships: [
                ];
            };
            "push_tokens": {
                Row: {
                    "created_at": string;
                    "id": string;
                    "last_seen_at": string;
                    "platform": Database["public"]['Enums']["push_platform"];
                    "token": string;
                    "user_id": string;
                };
                ComputedFields: never;
                Insert: {
                    "created_at"?: string;
                    "id"?: string;
                    "last_seen_at"?: string;
                    "platform": Database["public"]['Enums']["push_platform"];
                    "token": string;
                    "user_id": string;
                };
                Update: {
                    "created_at"?: string;
                    "id"?: string;
                    "last_seen_at"?: string;
                    "platform"?: Database["public"]['Enums']["push_platform"];
                    "token"?: string;
                    "user_id"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "push_tokens_user_id_fkey";
                        columns: [
                            "user_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "profiles";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "savings": {
                Row: {
                    "amount_saved": number;
                    "category_id": string;
                    "created_at": string;
                    "date": string;
                    "id": string;
                    "note": string | null;
                    "title": string;
                    "user_id": string;
                };
                ComputedFields: never;
                Insert: {
                    "amount_saved": number;
                    "category_id": string;
                    "created_at"?: string;
                    "date": string;
                    "id"?: string;
                    "note"?: string | null;
                    "title": string;
                    "user_id": string;
                };
                Update: {
                    "amount_saved"?: number;
                    "category_id"?: string;
                    "created_at"?: string;
                    "date"?: string;
                    "id"?: string;
                    "note"?: string | null;
                    "title"?: string;
                    "user_id"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "savings_category_id_fkey";
                        columns: [
                            "category_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "categories";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "savings_user_id_fkey";
                        columns: [
                            "user_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "profiles";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "settlements": {
                Row: {
                    "amount": number;
                    "client_request_id": string;
                    "created_at": string;
                    "created_by": string;
                    "date": string;
                    "id": string;
                    "note": string | null;
                    "notified_at": string | null;
                    "paid_by": string;
                    "paid_to": string;
                    "space_id": string;
                };
                ComputedFields: never;
                Insert: {
                    "amount": number;
                    "client_request_id": string;
                    "created_at"?: string;
                    "created_by": string;
                    "date": string;
                    "id"?: string;
                    "note"?: string | null;
                    "notified_at"?: string | null;
                    "paid_by": string;
                    "paid_to": string;
                    "space_id": string;
                };
                Update: {
                    "amount"?: number;
                    "client_request_id"?: string;
                    "created_at"?: string;
                    "created_by"?: string;
                    "date"?: string;
                    "id"?: string;
                    "note"?: string | null;
                    "notified_at"?: string | null;
                    "paid_by"?: string;
                    "paid_to"?: string;
                    "space_id"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "settlements_created_by_fkey";
                        columns: [
                            "created_by"
                        ];
                        isOneToOne: false;
                        referencedRelation: "profiles";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "settlements_paid_by_fkey";
                        columns: [
                            "paid_by"
                        ];
                        isOneToOne: false;
                        referencedRelation: "profiles";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "settlements_paid_to_fkey";
                        columns: [
                            "paid_to"
                        ];
                        isOneToOne: false;
                        referencedRelation: "profiles";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "settlements_space_id_fkey";
                        columns: [
                            "space_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "spaces";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "space_invitations": {
                Row: {
                    "accepted_at": string | null;
                    "accepted_by": string | null;
                    "code_hash": string;
                    "created_at": string;
                    "created_by": string;
                    "expires_at": string;
                    "id": string;
                    "invited_role": Database["public"]['Enums']["member_role"];
                    "revoked_at": string | null;
                    "space_id": string;
                    "token_hash": string;
                };
                ComputedFields: never;
                Insert: {
                    "accepted_at"?: string | null;
                    "accepted_by"?: string | null;
                    "code_hash": string;
                    "created_at"?: string;
                    "created_by": string;
                    "expires_at": string;
                    "id"?: string;
                    "invited_role"?: Database["public"]['Enums']["member_role"];
                    "revoked_at"?: string | null;
                    "space_id": string;
                    "token_hash": string;
                };
                Update: {
                    "accepted_at"?: string | null;
                    "accepted_by"?: string | null;
                    "code_hash"?: string;
                    "created_at"?: string;
                    "created_by"?: string;
                    "expires_at"?: string;
                    "id"?: string;
                    "invited_role"?: Database["public"]['Enums']["member_role"];
                    "revoked_at"?: string | null;
                    "space_id"?: string;
                    "token_hash"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "space_invitations_accepted_by_fkey";
                        columns: [
                            "accepted_by"
                        ];
                        isOneToOne: false;
                        referencedRelation: "profiles";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "space_invitations_created_by_fkey";
                        columns: [
                            "created_by"
                        ];
                        isOneToOne: false;
                        referencedRelation: "profiles";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "space_invitations_space_id_fkey";
                        columns: [
                            "space_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "spaces";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "space_members": {
                Row: {
                    "joined_at": string;
                    "left_at": string | null;
                    "role": Database["public"]['Enums']["member_role"];
                    "space_id": string;
                    "status": Database["public"]['Enums']["member_status"];
                    "user_id": string;
                };
                ComputedFields: never;
                Insert: {
                    "joined_at"?: string;
                    "left_at"?: string | null;
                    "role"?: Database["public"]['Enums']["member_role"];
                    "space_id": string;
                    "status"?: Database["public"]['Enums']["member_status"];
                    "user_id": string;
                };
                Update: {
                    "joined_at"?: string;
                    "left_at"?: string | null;
                    "role"?: Database["public"]['Enums']["member_role"];
                    "space_id"?: string;
                    "status"?: Database["public"]['Enums']["member_status"];
                    "user_id"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "space_members_space_id_fkey";
                        columns: [
                            "space_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "spaces";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "space_members_user_id_fkey";
                        columns: [
                            "user_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "profiles";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "spaces": {
                Row: {
                    "archived_at": string | null;
                    "created_at": string;
                    "created_by": string;
                    "currency": string;
                    "id": string;
                    "is_archived": boolean;
                    "kind": Database["public"]['Enums']["space_kind"] | null;
                    "name": string;
                    "type": Database["public"]['Enums']["space_type"];
                    "updated_at": string;
                };
                ComputedFields: never;
                Insert: {
                    "archived_at"?: string | null;
                    "created_at"?: string;
                    "created_by": string;
                    "currency"?: string;
                    "id"?: string;
                    "is_archived"?: never;
                    "kind"?: Database["public"]['Enums']["space_kind"] | null;
                    "name": string;
                    "type": Database["public"]['Enums']["space_type"];
                    "updated_at"?: string;
                };
                Update: {
                    "archived_at"?: string | null;
                    "created_at"?: string;
                    "created_by"?: string;
                    "currency"?: string;
                    "id"?: string;
                    "is_archived"?: never;
                    "kind"?: Database["public"]['Enums']["space_kind"] | null;
                    "name"?: string;
                    "type"?: Database["public"]['Enums']["space_type"];
                    "updated_at"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "spaces_created_by_fkey";
                        columns: [
                            "created_by"
                        ];
                        isOneToOne: false;
                        referencedRelation: "profiles";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
        };
        Views: {
            [_ in never]: never;
        };
        Functions: {
            "change_role": {
                Args: {
                    "p_role": Database["public"]['Enums']["member_role"];
                    "p_space_id": string;
                    "p_user_id": string;
                };
                Returns: {
                    "joined_at": string;
                    "left_at": string | null;
                    "role": Database["public"]['Enums']["member_role"];
                    "space_id": string;
                    "status": Database["public"]['Enums']["member_status"];
                    "user_id": string;
                };
                SetofOptions: {
                    from: "*";
                    to: "space_members";
                    isOneToOne: true;
                    isSetofReturn: false;
                };
            };
            "complete_onboarding": {
                Args: {
                    "p_avatar": string;
                    "p_display_name": string;
                    "p_shared_space_name"?: string;
                    "p_usage_intent": Database["public"]['Enums']["usage_intent"];
                };
                Returns: Database["public"]['CompositeTypes']["onboarding_result"];
                SetofOptions: {
                    from: "*";
                    to: "onboarding_result";
                    isOneToOne: true;
                    isSetofReturn: false;
                };
            };
            "create_expense": {
                Args: {
                    "p_amount": number;
                    "p_category_id": string;
                    "p_client_request_id": string;
                    "p_date": string;
                    "p_notes"?: string;
                    "p_paid_by": string;
                    "p_source"?: Database["public"]['Enums']["expense_source"];
                    "p_space_id": string;
                    "p_splits": Json;
                    "p_title": string;
                };
                Returns: {
                    "amount": number;
                    "category_id": string;
                    "client_request_id": string;
                    "created_at": string;
                    "created_by": string;
                    "date": string;
                    "id": string;
                    "notes": string | null;
                    "notified_at": string | null;
                    "paid_by": string;
                    "source": Database["public"]['Enums']["expense_source"];
                    "space_id": string;
                    "title": string;
                    "updated_at": string;
                };
                SetofOptions: {
                    from: "*";
                    to: "expenses";
                    isOneToOne: true;
                    isSetofReturn: false;
                };
            };
            "create_settlement": {
                Args: {
                    "p_amount": number;
                    "p_client_request_id": string;
                    "p_date": string;
                    "p_expected_balance"?: number;
                    "p_note"?: string;
                    "p_paid_by": string;
                    "p_paid_to": string;
                    "p_space_id": string;
                };
                Returns: {
                    "amount": number;
                    "client_request_id": string;
                    "created_at": string;
                    "created_by": string;
                    "date": string;
                    "id": string;
                    "note": string | null;
                    "notified_at": string | null;
                    "paid_by": string;
                    "paid_to": string;
                    "space_id": string;
                };
                SetofOptions: {
                    from: "*";
                    to: "settlements";
                    isOneToOne: true;
                    isSetofReturn: false;
                };
            };
            "create_space": {
                Args: {
                    "p_kind": Database["public"]['Enums']["space_kind"];
                    "p_name": string;
                };
                Returns: {
                    "archived_at": string | null;
                    "created_at": string;
                    "created_by": string;
                    "currency": string;
                    "id": string;
                    "is_archived": boolean;
                    "kind": Database["public"]['Enums']["space_kind"] | null;
                    "name": string;
                    "type": Database["public"]['Enums']["space_type"];
                    "updated_at": string;
                };
                SetofOptions: {
                    from: "*";
                    to: "spaces";
                    isOneToOne: true;
                    isSetofReturn: false;
                };
            };
            "edge_account_delete": {
                Args: {
                    "p_actor": string;
                };
                Returns: boolean;
            };
            "edge_claim_push": {
                Args: {
                    "p_actor": string;
                    "p_entity": string;
                    "p_event": string;
                    "p_space": string;
                };
                Returns: Json;
            };
            "edge_due_receipts": {
                Args: Record<PropertyKey, never>;
                Returns: Json;
            };
            "edge_invite": {
                Args: {
                    "p_action": string;
                    "p_actor": string;
                    "p_input": Json;
                };
                Returns: Json;
            };
            "edge_push_batch": {
                Args: {
                    "p_actor": string;
                    "p_devices": Json;
                    "p_entity"?: string;
                    "p_event"?: string;
                    "p_space": string;
                };
                Returns: Json;
            };
            "edge_push_results": {
                Args: {
                    "p_results": Json;
                };
                Returns: undefined;
            };
            "get_my_profile": {
                Args: Record<PropertyKey, never>;
                Returns: {
                    "avatar": string;
                    "created_at": string;
                    "deleted_at": string | null;
                    "display_name": string | null;
                    "id": string;
                    "onboarding_completed_at": string | null;
                    "onboarding_shared_space_id": string | null;
                    "push_details": boolean;
                    "updated_at": string;
                    "usage_intent": Database["public"]['Enums']["usage_intent"] | null;
                };
                SetofOptions: {
                    from: "*";
                    to: "profiles";
                    isOneToOne: true;
                    isSetofReturn: false;
                };
            };
            "leave_space": {
                Args: {
                    "p_space_id": string;
                };
                Returns: undefined;
            };
            "list_space_invitations": {
                Args: {
                    "p_space_id": string;
                };
                Returns: {
                    "created_at": string;
                    "created_by": string;
                    "expires_at": string;
                    "id": string;
                    "invited_role": Database["public"]['Enums']["member_role"];
                }[];
            };
            "register_push_token": {
                Args: {
                    "p_platform": Database["public"]['Enums']["push_platform"];
                    "p_token": string;
                };
                Returns: undefined;
            };
            "remove_member": {
                Args: {
                    "p_space_id": string;
                    "p_user_id": string;
                };
                Returns: undefined;
            };
            "set_push_details": {
                Args: {
                    "p_enabled": boolean;
                };
                Returns: undefined;
            };
            "update_expense": {
                Args: {
                    "p_amount": number;
                    "p_category_id": string;
                    "p_date": string;
                    "p_expected_updated_at"?: string;
                    "p_expense_id": string;
                    "p_notes"?: string;
                    "p_paid_by": string;
                    "p_splits": Json;
                    "p_title": string;
                };
                Returns: {
                    "amount": number;
                    "category_id": string;
                    "client_request_id": string;
                    "created_at": string;
                    "created_by": string;
                    "date": string;
                    "id": string;
                    "notes": string | null;
                    "notified_at": string | null;
                    "paid_by": string;
                    "source": Database["public"]['Enums']["expense_source"];
                    "space_id": string;
                    "title": string;
                    "updated_at": string;
                };
                SetofOptions: {
                    from: "*";
                    to: "expenses";
                    isOneToOne: true;
                    isSetofReturn: false;
                };
            };
        };
        Enums: {
            "expense_source": "manual" | "inbox";
            "member_role": "owner" | "admin" | "member";
            "member_status": "active" | "left" | "removed";
            "push_platform": "android" | "ios";
            "space_kind": "couple" | "family" | "roommates" | "friends" | "other";
            "space_type": "personal" | "shared";
            "usage_intent": "just_me" | "partner" | "family" | "roommates";
        };
        CompositeTypes: {
            "onboarding_result": {
                "personal_space_id": string | null;
                "shared_space_id": string | null;
                "usage_intent": Database["public"]['Enums']["usage_intent"] | null;
                "onboarding_completed_at": string | null;
            };
        };
    };
};
type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>;
type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">];
export type Tables<DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"]) | {
    schema: keyof DatabaseWithoutInternals;
}, TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
} ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] & DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"]) : never = never> = DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
} ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] & DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
    Row: infer R;
} ? R : never : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"]) ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
    Row: infer R;
} ? R : never : never;
export type TablesInsert<DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"] | {
    schema: keyof DatabaseWithoutInternals;
}, TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
} ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] : never = never> = DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
} ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
    Insert: infer I;
} ? I : never : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"] ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
    Insert: infer I;
} ? I : never : never;
export type TablesUpdate<DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"] | {
    schema: keyof DatabaseWithoutInternals;
}, TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
} ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] : never = never> = DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
} ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
    Update: infer U;
} ? U : never : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"] ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
    Update: infer U;
} ? U : never : never;
export type Enums<DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"] | {
    schema: keyof DatabaseWithoutInternals;
}, EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
} ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"] : never = never> = DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
} ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName] : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"] ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions] : never;
export type CompositeTypes<PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"] | {
    schema: keyof DatabaseWithoutInternals;
}, CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
} ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"] : never = never> = PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
} ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName] : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"] ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions] : never;
export const Constants = {
    "public": {
        Enums: {
            "expense_source": ["manual", "inbox"], "member_role": ["owner", "admin", "member"], "member_status": ["active", "left", "removed"], "push_platform": ["android", "ios"], "space_kind": ["couple", "family", "roommates", "friends", "other"], "space_type": ["personal", "shared"], "usage_intent": ["just_me", "partner", "family", "roommates"]
        }
    }
} as const;
