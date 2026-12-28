"use client";

import { useActionState, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  MenuItem,
  Paper,
  Snackbar,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from "@mui/material";
import PersonAddIcon from "@mui/icons-material/PersonAdd";
import {
  createUser,
  updateUserRole,
  type CreateUserState,
} from "@/app/(app)/settings/users-actions";
import { useT } from "@/lib/i18n/context";
import { ASSIGNABLE_ROLES, type AdminUser, type AssignableRole } from "@/lib/types";

const initialState: CreateUserState = { error: null, ok: false };

export default function UsersManager({ users }: { users: AdminUser[] }) {
  const T = useT();
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [notice, setNotice] = useState<"created" | "roleChanged" | null>(null);
  const [role, setRole] = useState<AssignableRole>("technician");
  const [roleError, setRoleError] = useState<string | null>(null);
  const [savingRole, startSavingRole] = useTransition();
  const U = T.settings.users;

  const [state, action, pending] = useActionState(
    async (prev: CreateUserState, formData: FormData) => {
      const next = await createUser(prev, formData);
      if (next.ok) {
        setNotice("created");
        setRole("technician");
        formRef.current?.reset();
        router.refresh();
      }
      return next;
    },
    initialState,
  );

  function changeRole(userId: string, next: AssignableRole) {
    setRoleError(null);
    startSavingRole(async () => {
      const { error } = await updateUserRole(userId, next);
      if (error) setRoleError(error);
      else setNotice("roleChanged");
    });
  }

  return (
    <Box sx={{ maxWidth: 900 }}>
      <Typography variant="subtitle1" sx={{ mb: 2, fontWeight: 700 }}>
        {U.heading}
      </Typography>

      {state.error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {state.error}
        </Alert>
      )}

      <Box component="form" ref={formRef} action={action} sx={{ mb: 4 }}>
        <Stack spacing={2} sx={{ maxWidth: 480 }}>
          <TextField
            name="email"
            label={U.email}
            type="email"
            required
            fullWidth
            autoComplete="off"
          />
          <TextField
            name="fullName"
            label={U.fullName}
            required
            fullWidth
            autoComplete="off"
          />
          <TextField
            name="password"
            label={U.password}
            type="password"
            required
            fullWidth
            autoComplete="new-password"
          />
          <TextField
            select
            name="role"
            label={U.cols.role}
            value={role}
            onChange={(e) => setRole(e.target.value as AssignableRole)}
            required
            fullWidth
          >
            {ASSIGNABLE_ROLES.map((r) => (
              <MenuItem key={r} value={r}>
                {U.roles[r]}
              </MenuItem>
            ))}
          </TextField>
          <Box>
            <Button
              type="submit"
              variant="contained"
              disabled={pending}
              startIcon={
                pending ? (
                  <CircularProgress size={16} color="inherit" />
                ) : (
                  <PersonAddIcon />
                )
              }
            >
              {U.create}
            </Button>
          </Box>
        </Stack>
      </Box>

      <Typography variant="subtitle1" sx={{ mb: 1, fontWeight: 700 }}>
        {U.listHeading}
      </Typography>
      {roleError && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {roleError}
        </Alert>
      )}
      <TableContainer component={Paper} variant="outlined">
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>{U.cols.name}</TableCell>
              <TableCell>{U.cols.email}</TableCell>
              <TableCell>{U.cols.role}</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {users.map((u) => (
              <TableRow key={u.id}>
                <TableCell>{u.full_name || "—"}</TableCell>
                <TableCell>{u.email}</TableCell>
                <TableCell>
                  {u.role === "admin" ? (
                    U.roles[u.role]
                  ) : (
                    <TextField
                      select
                      size="small"
                      variant="standard"
                      value={u.role}
                      disabled={savingRole}
                      onChange={(e) => changeRole(u.id, e.target.value as AssignableRole)}
                      slotProps={{
                        select: {
                          inputProps: { "aria-label": `${U.cols.role}: ${u.email}` },
                        },
                      }}
                    >
                      {ASSIGNABLE_ROLES.map((r) => (
                        <MenuItem key={r} value={r}>
                          {U.roles[r]}
                        </MenuItem>
                      ))}
                    </TextField>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>

      <Snackbar
        open={notice !== null}
        autoHideDuration={2500}
        onClose={() => setNotice(null)}
        message={notice && U[notice]}
      />
    </Box>
  );
}
